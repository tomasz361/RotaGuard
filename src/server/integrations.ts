import fs from "node:fs/promises";
import path from "node:path";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Resend } from "resend";
import Stripe from "stripe";
import { db, type Tx } from "./db.ts";
import { AppError, notFound } from "./errors.ts";
import { appUrl } from "./env.ts";

export const configured = {
  stripe: () => !!(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PRICE_SINGLE && process.env.STRIPE_PRICE_MULTI),
  resend: () => !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM),
  r2: () => !!(process.env.R2_ACCOUNT_ID && process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY && process.env.R2_BUCKET),
  claude: () => !!process.env.ANTHROPIC_API_KEY,
};

// ---- Email (Resend) ----
/** Sends one email. With a dedupe key, a repeat of the same message is skipped. Without Resend keys it is recorded, not sent. */
export async function sendEmail(m: { to: string; subject: string; text: string; homeId?: string; dedupe?: string }) {
  const d = await db();
  const [row] = await d.q(`insert into email_log(home_id,recipient,subject,body,status,dedupe_key) values ($1,$2,$3,$4,'logged',$5) on conflict (dedupe_key) do nothing returning id`,
    [m.homeId ?? null, m.to, m.subject, m.dedupe?.startsWith("auth:") ? "" : m.text, m.dedupe?.startsWith("auth:") ? null : m.dedupe ?? null]);
  if (!row) return "duplicate" as const;
  if (!configured.resend()) return "logged" as const;
  let status: "sent" | "failed" = "failed";
  try {
    const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({ from: process.env.EMAIL_FROM!, to: m.to, subject: m.subject, text: m.text });
    if (error) console.error("Resend rejected an email:", error.message); else status = "sent";
  } catch (e) { console.error("Resend request failed:", (e as Error).message); }
  // Clearing the key on failure lets the next run try again.
  await d.q("update email_log set status=$2, dedupe_key=case when $2='failed' then null else dedupe_key end where id=$1", [row.id, status]);
  return status;
}

// ---- Documents (Cloudflare R2; without keys, the PostgreSQL database, or local disk in a local demo) ----
const r2 = () => new S3Client({ region: "auto", endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID!, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY! } });
const localPath = (key: string) => path.join(/*turbopackIgnore: true*/ process.env.FILES_DIR ?? path.join(process.cwd(), ".data", "files"), ...key.split("/"));

export async function putFile(key: string, body: Buffer, contentType: string) {
  if (configured.r2()) await r2().send(new PutObjectCommand({ Bucket: process.env.R2_BUCKET, Key: key, Body: body, ContentType: contentType }));
  else if ((await db()).kind === "postgres") await (await db()).q("insert into stored_files(key,body) values ($1,$2)", [key, body]);
  else { await fs.mkdir(path.dirname(localPath(key)), { recursive: true }); await fs.writeFile(localPath(key), body); }
}
/** R2 files are served by a link that lasts one minute; other files are returned directly. */
export async function getFile(key: string, filename: string): Promise<{ url: string } | { body: Buffer }> {
  if (configured.r2()) return { url: await getSignedUrl(r2(), new GetObjectCommand({ Bucket: process.env.R2_BUCKET, Key: key, ResponseContentDisposition: `inline; filename="${filename.replace(/[^\w. -]/g, "_")}"` }), { expiresIn: 60 }) };
  if ((await db()).kind === "postgres") {
    const [f] = await (await db()).q<{ body: Buffer }>("select body from stored_files where key=$1", [key]);
    if (!f) throw notFound("That file");
    return { body: f.body };
  }
  return { body: await fs.readFile(localPath(key)) };
}
export async function removeFile(key: string) {
  if (configured.r2()) await r2().send(new DeleteObjectCommand({ Bucket: process.env.R2_BUCKET, Key: key }));
  else if ((await db()).kind === "postgres") await (await db()).q("delete from stored_files where key=$1", [key]);
  else await fs.rm(localPath(key), { force: true });
}
export function sniffType(b: Buffer): string | null {
  if (b.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  return null;
}

// ---- Billing (Stripe) ----
export const stripe = () => new Stripe(process.env.STRIPE_SECRET_KEY!);
const needStripe = () => { if (!configured.stripe()) throw new AppError(503, "Online billing isn't connected on this installation yet. Add the Stripe keys to turn it on."); };

export async function checkoutUrl(org: { id: string; email: string; customerId: string | null }, plan: "single" | "multi", homes: number) {
  needStripe();
  if (plan === "single" && homes > 1) throw new AppError(409, "The Single Home plan covers one home. Choose Multi-Facility.");
  const s = await stripe().checkout.sessions.create({
    mode: "subscription", client_reference_id: org.id, metadata: { org_id: org.id, plan }, subscription_data: { metadata: { org_id: org.id, plan } },
    line_items: [{ price: plan === "single" ? process.env.STRIPE_PRICE_SINGLE! : process.env.STRIPE_PRICE_MULTI!, quantity: plan === "single" ? 1 : Math.max(2, homes) }],
    ...(org.customerId ? { customer: org.customerId } : { customer_email: org.email }),
    success_url: `${appUrl()}/api/billing/return?session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${appUrl()}/account`,
  });
  return s.url!;
}
export async function portalUrl(customerId: string) {
  needStripe();
  return (await stripe().billingPortal.sessions.create({ customer: customerId, return_url: `${appUrl()}/account` })).url;
}
const idOf = (x: string | { id: string } | null | undefined) => (typeof x === "string" ? x : x?.id ?? null);

/** Called by both the webhook and the return page, whichever arrives first. Running it twice changes nothing. */
export async function applyCheckout(t: Tx, s: Stripe.Checkout.Session) {
  if (s.status !== "complete" || (s.payment_status !== "paid" && s.payment_status !== "no_payment_required")) return false;
  const org = s.client_reference_id ?? s.metadata?.org_id, plan = s.metadata?.plan;
  if (!org || (plan !== "single" && plan !== "multi")) return false;
  const r = await t.q("update organisations set plan=$2,billing_status='active',stripe_customer_id=$3,stripe_subscription_id=$4 where id=$1 returning id", [org, plan, idOf(s.customer), idOf(s.subscription)]);
  return r.length === 1;
}
export async function applySubscription(t: Tx, sub: Stripe.Subscription) {
  const status = sub.status === "active" || sub.status === "trialing" ? "active" : sub.status === "past_due" ? "past_due" : "cancelled";
  const price = sub.items.data[0]?.price.id;
  const plan = price === process.env.STRIPE_PRICE_MULTI ? "multi" : price === process.env.STRIPE_PRICE_SINGLE ? "single" : null;
  await t.q("update organisations set billing_status=$2, plan=coalesce($3,plan) where stripe_subscription_id=$1", [sub.id, status, plan]);
}
export async function syncHomeQuantity(subscriptionId: string | null, homes: number) {
  if (!subscriptionId || !configured.stripe()) return;
  const sub = await stripe().subscriptions.retrieve(subscriptionId);
  const item = sub.items.data[0];
  if (item && item.quantity !== homes) await stripe().subscriptions.update(subscriptionId, { items: [{ id: item.id, quantity: Math.max(2, homes) }], proration_behavior: "create_prorations" });
}
