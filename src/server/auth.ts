import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "./db.ts";
import { appUrl } from "./env.ts";
import { AppError, notFound } from "./errors.ts";
import { hashSecret, newToken, sha256, verifySecret } from "./crypto.ts";
import { ukToday } from "@/domain/time";

export const SESSION_COOKIE = "rg_session";
export const KIOSK_COOKIE = "rg_kiosk";
const SESSION_DAYS = 14;

export interface User {
  id: string; orgId: string; email: string; name: string; jobTitle: string; role: "owner" | "manager" | "viewer";
  org: { name: string; plan: "trial" | "single" | "multi"; billingStatus: string; trialEndsOn: string | null; hasStripe: boolean; canWrite: boolean };
}
export interface HomeRow {
  id: string; name: string; address: string; care_type: "residential" | "nursing"; jurisdiction: "cqc" | "ci"; registration_no: string;
  bed_count: number; records_from: string; max_week_minutes: number; check_renewal_months: number; payroll_config: any; kiosk_token_hash: string | null;
}

export async function setCookie(name: string, value: string, days: number, path = "/") {
  (await cookies()).set(name, value, { httpOnly: true, sameSite: "lax", secure: appUrl().startsWith("https"), path, maxAge: days * 86_400 });
}
export async function startSession(userId: string) {
  const token = newToken();
  await (await db()).q("insert into sessions(token_hash,user_id,expires_at) values ($1,$2, now() + make_interval(days => $3))", [sha256(token), userId, SESSION_DAYS]);
  await setCookie(SESSION_COOKIE, token, SESSION_DAYS);
}
export async function endSession() {
  const jar = await cookies();
  const t = jar.get(SESSION_COOKIE)?.value;
  if (t) await (await db()).q("delete from sessions where token_hash=$1", [sha256(t)]);
  jar.delete(SESSION_COOKIE);
}

export const currentUser = cache(async (): Promise<User | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const [r] = await (await db()).q(
    `select u.id,u.org_id,u.email,u.name,u.job_title,u.role,o.name org_name,o.plan,o.billing_status,o.trial_ends_on,o.stripe_customer_id
     from sessions s join users u on u.id=s.user_id join organisations o on o.id=u.org_id where s.token_hash=$1 and s.expires_at>now()`, [sha256(token)]);
  if (!r) return null;
  const trialLive = r.billing_status === "trialing" && (!r.trial_ends_on || r.trial_ends_on >= ukToday());
  return {
    id: r.id, orgId: r.org_id, email: r.email, name: r.name, jobTitle: r.job_title, role: r.role,
    org: { name: r.org_name, plan: r.plan, billingStatus: r.billing_status, trialEndsOn: r.trial_ends_on, hasStripe: !!r.stripe_customer_id,
      // A lapsed customer keeps full read and export access: their evidence belongs to them.
      canWrite: trialLive || r.billing_status === "active" || r.billing_status === "past_due" },
  };
});
export async function requireUser() {
  const u = await currentUser();
  if (!u) redirect("/login");
  return u;
}
export const listHomes = cache(async (orgId: string) => (await db()).q<HomeRow>("select * from homes where org_id=$1 order by name", [orgId]));
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export async function homeFor(user: User, homeId: string): Promise<HomeRow> {
  if (UUID.test(homeId)) {
    const [h] = await (await db()).q<HomeRow>("select * from homes where id=$1 and org_id=$2", [homeId, user.orgId]);
    if (h) return h;
  }
  throw notFound("That home");
}

export async function login(email: string, password: string) {
  const d = await db();
  const [u] = await d.q("select id,password_hash,failed_logins,locked_until from users where lower(email)=lower($1)", [email]);
  if (u?.locked_until && +new Date(u.locked_until) > Date.now()) throw new AppError(429, "Too many attempts. Try again in 15 minutes.");
  const ok = await verifySecret(password, u?.password_hash ?? null);
  if (!u || !ok) {
    if (u) await d.q(`update users set failed_logins = case when failed_logins>=7 then 0 else failed_logins+1 end,
      locked_until = case when failed_logins>=7 then now()+interval '15 minutes' else null end where id=$1`, [u.id]);
    throw new AppError(401, "That email and password don't match.");
  }
  await d.q("update users set failed_logins=0, locked_until=null where id=$1", [u.id]);
  await startSession(u.id);
}
export async function setPassword(token: string, password: string) {
  const d = await db();
  const hash = await hashSecret(password);
  const id = await d.tx(async (t) => {
    const [r] = await t.q("update password_tokens set used_at=now() where token_hash=$1 and used_at is null and expires_at>now() returning user_id", [sha256(token)]);
    if (!r) throw new AppError(400, "This link has expired or has already been used. Request a new one.");
    await t.q("update users set password_hash=$2, failed_logins=0, locked_until=null where id=$1", [r.user_id, hash]);
    await t.q("delete from sessions where user_id=$1", [r.user_id]);
    return r.user_id as string;
  });
  await startSession(id);
}
export async function passwordLink(userId: string, days = 3) {
  const token = newToken();
  await (await db()).q("insert into password_tokens(token_hash,user_id,expires_at) values ($1,$2,now()+make_interval(days=>$3))", [sha256(token), userId, days]);
  return `${appUrl()}/set-password?token=${token}`;
}
