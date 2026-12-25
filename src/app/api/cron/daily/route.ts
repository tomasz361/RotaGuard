import { timingSafeEqual } from "node:crypto";
import { fmtDate, mondayOf, ukToday } from "@/domain/time";
import { db } from "@/server/db";
import type { HomeRow } from "@/server/auth";
import { appUrl } from "@/server/env";
import { sendEmail } from "@/server/integrations";
import { expiries, supervisionDue } from "@/server/queries";

/** Emails each home's managers a weekly digest of what has lapsed or expires within 30 days. Safe to run every day. */
async function run(req: Request) {
  const want = Buffer.from(`Bearer ${process.env.CRON_SECRET ?? ""}`), got = Buffer.from(req.headers.get("authorization") ?? "");
  if (!process.env.CRON_SECRET || want.length !== got.length || !timingSafeEqual(want, got)) return new Response("Not allowed", { status: 401 });
  const d = await db(), today = ukToday(), week = mondayOf(today);
  await d.q("delete from sessions where expires_at<now()");
  await d.q("delete from password_tokens where expires_at<now()-interval '7 days'");
  const homes = await d.q<HomeRow & { org_id: string }>("select h.* from homes h join organisations o on o.id=h.org_id where o.billing_status in ('active','past_due') or (o.billing_status='trialing' and o.trial_ends_on>=$1)", [today]);
  const count: Record<string, number> = {};
  for (const h of homes) {
    const exp = await expiries(d, h, today, 30), sup = (await supervisionDue(d, h.id, today)).filter((s) => s.overdueDays > 0);
    if (!exp.length && !sup.length) continue;
    const lines = [...exp.map((e) => `- ${e.name}: ${e.what} ${e.expires ? (e.days! < 0 ? `expired ${fmtDate(e.expires)}` : `expires ${fmtDate(e.expires)}`) : "not recorded"}`), ...sup.map((s) => `- ${s.name}: ${s.kind} was due ${fmtDate(s.due)}`)];
    for (const u of await d.q("select id,email from users where org_id=$1 and role<>'viewer'", [h.org_id])) {
      const r = await sendEmail({ homeId: h.id, to: u.email, dedupe: `digest:${h.id}:${u.id}:${week}`, subject: `${h.name}: ${lines.length} staff ${lines.length === 1 ? "record needs" : "records need"} attention`, text: `${lines.join("\n")}\n\nOpen RotaGuard: ${appUrl()}/h/${h.id}` });
      count[r] = (count[r] ?? 0) + 1;
    }
  }
  return Response.json({ homes: homes.length, emails: count });
}
// Vercel's scheduler sends GET; Render's cron job sends POST. Both carry the secret.
export { run as GET, run as POST };
