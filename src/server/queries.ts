import { addDays, addMonths, daysBetween, mondayOf, ukToday, type ISODate } from "@/domain/time";
import { needsSssc } from "@/domain/engine";
import type { Role } from "@/domain/types";
import type { Tx } from "./db.ts";
import type { HomeRow } from "./auth.ts";
import { assess, loadWeek, snapshotIsStale, type FindingWithOverride } from "./week.ts";
import { clockIssueCount, PUBLISHED, variance } from "./evidence.ts";

export interface Expiry { staffId: string; name: string; role: Role; what: string; expires: ISODate | null; days: number | null }

/** Registrations, checks and required training that have lapsed, are missing, or expire within `within` days. */
export async function expiries(t: Tx, home: HomeRow, today: ISODate, within = 90): Promise<Expiry[]> {
  const staff = await t.q("select * from staff where home_id=$1 and (leave_date is null or leave_date>=$2)", [home.id, today]);
  const train = await t.q(`select s.id staff_id, c.name, c.code, max(tr.expires_on) expires from staff s join courses c on c.home_id=s.home_id and not c.archived and s.role=any(c.roles)
    left join training_records tr on tr.staff_id=s.id and tr.course_id=c.id where s.home_id=$1 and (s.leave_date is null or s.leave_date>=$2) group by s.id,c.id,c.name,c.code`, [home.id, today]);
  const byId = new Map(staff.map((s) => [s.id, s]));
  const out: Expiry[] = [];
  const add = (s: any, what: string, expires: ISODate | null) => {
    const days = expires ? daysBetween(today, expires) : null;
    if (days === null || days <= within) out.push({ staffId: s.id, name: `${s.first_name} ${s.last_name}`, role: s.role, what, expires, days });
  };
  for (const s of staff) {
    if (s.role === "registered_nurse") add(s, "NMC registration", s.nmc_expiry);
    if (needsSssc(home, s.role)) add(s, "SSSC registration", s.sssc_expiry);
    // DBS and PVG checks have no legal expiry, so the date is the home's own renewal policy.
    add(s, s.check_date ? `${s.check_type} check renewal` : `${s.check_type} check`, s.check_date ? addMonths(s.check_date, home.check_renewal_months) : null);
  }
  for (const r of train) add(byId.get(r.staff_id), r.name, r.expires);
  return out.sort((a, b) => (a.days ?? -99999) - (b.days ?? -99999) || a.name.localeCompare(b.name));
}

export async function supervisionDue(t: Tx, homeId: string, today: ISODate) {
  const rows = await t.q(`select s.id staff_id, s.first_name||' '||s.last_name "name", s.role, s.start_date, k.kind, v.held_on, v.next_due from staff s cross join (values ('supervision'),('appraisal')) k(kind)
    left join lateral (select held_on,next_due from supervisions x where x.staff_id=s.id and x.kind=k.kind order by held_on desc, recorded_at desc limit 1) v on true
    where s.home_id=$1 and (s.leave_date is null or s.leave_date>=$2) order by v.next_due nulls first, 2`, [homeId, today]);
  return rows.map((r) => {
    // With nothing recorded, the first supervision falls due 8 weeks after starting and the first appraisal after a year.
    const due: ISODate = r.next_due ?? addDays(r.start_date, r.kind === "supervision" ? 56 : 365);
    return { staffId: r.staff_id as string, name: r.name as string, role: r.role as Role, kind: r.kind as "supervision" | "appraisal", heldOn: r.held_on as ISODate | null, due, overdueDays: Math.max(0, daysBetween(due, today)) };
  });
}

export async function openOverrides(t: Tx, homeId: string) {
  return t.q(`select o.*, c.closed_at, c.closed_name, c.note closure_note from overrides o left join override_closures c on c.override_id=o.id where o.home_id=$1 order by (c.closed_at is null) desc, case when c.closed_at is null then o.mitigation_due end, o.signed_at desc`, [homeId]);
}

export async function dashboard(t: Tx, home: HomeRow, now = new Date()) {
  const today = ukToday(now), week = mondayOf(today);
  const weeks = [];
  for (const w of [week, addDays(week, 7), addDays(week, 14), addDays(week, 21)]) {
    const loaded = await loadWeek(t, home.id, w);
    const a = assess(loaded);
    const [state] = await t.q("select r.dirty, p.version from rota_weeks r left join latest_publications p on p.home_id=r.home_id and p.week_start=r.week_start where r.home_id=$1 and r.week_start=$2", [home.id, w]);
    const stale = await snapshotIsStale(t, loaded, a.findings, today);
    const upcoming = (d: ISODate) => d >= today;
    const gaps = a.coverage.filter((c) => upcoming(c.date) && c.assigned < c.required).map((c) => ({ ...c, unit: loaded.units.find((u) => u.id === c.unitId)!.name }));
    weeks.push({ week: w, started: loaded.rows.length > 0, status: state?.version ? (state.dirty || stale ? "changed" : "published") : "draft", version: state?.version ?? 0,
      gaps, openShifts: gaps.reduce((n, g) => n + g.required - g.assigned, 0),
      needed: a.coverage.reduce((n, c) => n + c.required, 0), filled: a.coverage.reduce((n, c) => n + Math.min(c.assigned, c.required), 0),
      findings: a.findings.filter((f): f is FindingWithOverride => upcoming(f.date) && !f.override && f.rule !== "UNDERSTAFFED") });
  }
  // An empty week is the largest gap of all, so this week always counts, whether or not anyone has started its rota.
  const [now0, next] = weeks, counted = weeks.filter((w) => w.started || w === now0), open = counted.reduce((n, w) => n + w.openShifts, 0);
  const shiftGaps = { open, tone: !now0.started || now0.openShifts ? "red" as const : open || !next.started || now0.status === "draft" ? "amber" as const : "green" as const,
    note: !now0.started ? "This week has no rota" : now0.openShifts ? `${now0.openShifts} this week` : open ? `across ${counted.filter((w) => w.openShifts).length} rota ${counted.filter((w) => w.openShifts).length === 1 ? "week" : "weeks"}` : now0.status === "draft" ? "This week's rota isn't published" : !next.started ? "Next week has no rota yet" : "All planned shifts filled" };
  const exp = await expiries(t, home, today);
  const sup = (await supervisionDue(t, home.id, today)).filter((s) => s.overdueDays > 0);
  const overrides = (await openOverrides(t, home.id)).filter((o) => !o.closed_at);
  const [{ n: unsigned }] = await t.q(`select count(*) n from (${PUBLISHED} and ss.end_at<$2) p where not exists (select 1 from signoffs s where s.shift_id=p.shift_id)`, [home.id, now]);
  const [{ n: clocked }] = await t.q("select count(*) n from attendance where home_id=$1 and clock_out is null and not needs_review", [home.id]);
  return { today, weeks, shiftGaps, clockIssues: await clockIssueCount(t, home.id, now), expiries: exp, supervisions: sup, overrides, unsigned: Number(unsigned), clockedIn: Number(clocked), variance: await variance(t, home.id, addDays(week, -84), addDays(week, -7)) };
}
export type Dashboard = Awaited<ReturnType<typeof dashboard>>;
