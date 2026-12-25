import { currentUser, homeFor } from "@/server/auth";
import { brightPayCsv, sageCsv, xeroCsv } from "@/domain/payroll";
import { db } from "@/server/db";
import { AppError, notFound } from "@/server/errors";
import { attachment, fail } from "@/server/http";

const FORMATS = { sage: ["Sage 50", sageCsv], brightpay: ["BrightPay", brightPayCsv], xero: ["Xero", xeroCsv] } as const;
export async function GET(_: Request, { params }: { params: Promise<{ homeId: string; periodId: string; format: string }> }) {
  try {
    const p = await params, user = await currentUser();
    if (!user) throw new AppError(401, "Please sign in again.");
    const home = await homeFor(user, p.homeId);
    const [r] = /^[0-9a-f-]{36}$/i.test(p.periodId) ? await (await db()).q("select * from pay_periods where id=$1 and home_id=$2", [p.periodId, home.id]) : [];
    const f = Object.hasOwn(FORMATS, p.format) ? FORMATS[p.format as keyof typeof FORMATS] : undefined;
    if (!r || !f) throw notFound("That export");
    return attachment(f[1](r.lines, r.config), "text/csv; charset=utf-8", `${home.name} ${f[0]} ${r.from_date} to ${r.to_date}.csv`);
  } catch (e) { return fail(e); }
}
