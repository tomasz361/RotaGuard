import { careMinutes, type RateTable } from "@/domain/acuity";
import { evaluateWeek, type WeekInput } from "@/domain/engine";
import { addDays, shiftInstants, minutesBetween, weekDates, type ISODate } from "@/domain/time";
import { KINDS, type Finding, type HomeFacts, type ShiftFacts, type ShiftKind, type StaffFacts } from "@/domain/types";
import type { Tx } from "./db.ts";
import { notFound } from "./errors.ts";

export interface Template { id: string; name: string; kind: ShiftKind; start_min: number; end_min: number; break_min: number; is_standard: boolean }
export interface OverrideRow {
  id: string; fingerprint: string; rule: string; severity: string; finding: string; reason_code: string; mitigation: string; mitigation_due: string;
  signed_name: string; signed_title: string; signed_at: Date; closed_at: Date | null; closure_note: string | null; week_start: string;
}
export type FindingWithOverride = Finding & { override: OverrideRow | null };

/** SQL for a shift's paid minutes, measured between real instants so clock-change nights are right. */
export const PAID_SQL = (a: string) => `(extract(epoch from (
  (${a}.shift_date + make_interval(mins => case when ${a}.end_min<=${a}.start_min then ${a}.end_min+1440 else ${a}.end_min end)) at time zone 'Europe/London'
  - (${a}.shift_date + make_interval(mins => ${a}.start_min)) at time zone 'Europe/London'))/60 - ${a}.break_min)::int`;

export function toShift(r: any): ShiftFacts {
  const { start, end } = shiftInstants(r.shift_date, r.start_min, r.end_min);
  return {
    id: r.id, unitId: r.unit_id, kind: r.kind, date: r.shift_date, start, end, paidMinutes: minutesBetween(start, end) - r.break_min, staffId: r.staff_id,
    agency: r.agency_name ? { name: r.agency_name, worker: r.agency_worker, role: r.agency_role, pin: r.agency_pin, medCompetent: r.agency_med_competent } : null,
  };
}

export async function loadStaff(t: Tx, homeId: string): Promise<(StaffFacts & { unitId: string | null; employeeNo: string; email: string })[]> {
  const rows = await t.q(
    `select s.*, coalesce((select jsonb_object_agg(x.code, x.exp) from (
        select c.code, max(tr.expires_on)::text exp from training_records tr join courses c on c.id=tr.course_id where tr.staff_id=s.id group by c.code) x), '{}') training
     from staff s where s.home_id=$1 order by s.last_name, s.first_name`, [homeId]);
  return rows.map((r) => ({
    id: r.id, name: `${r.first_name} ${r.last_name}`, role: r.role, employmentType: r.employment_type, contractedMinutes: r.contracted_minutes,
    startDate: r.start_date, leaveDate: r.leave_date, wtdOptOut: r.wtd_opt_out, nmcPin: r.nmc_pin, nmcExpiry: r.nmc_expiry,
    ssscNumber: r.sssc_number, ssscExpiry: r.sssc_expiry, checkType: r.check_type, checkDate: r.check_date, training: r.training,
    unitId: r.unit_id, employeeNo: r.employee_no, email: r.email,
  }));
}

export async function requirementsFor(t: Tx, homeId: string, dates: ISODate[]) {
  const assessments = await t.q(`select a.* from acuity_assessments a join units u on u.id=a.unit_id
    where u.home_id=$1 and not u.archived and a.effective_from<=$2 order by a.effective_from desc, a.id desc`, [homeId, dates[dates.length - 1]]);
  const rates = await t.q("select effective_from, rates from acuity_rates where home_id=$1 and effective_from<=$2 order by effective_from desc, id desc", [homeId, dates[dates.length - 1]]);
  const out: WeekInput["requirements"] = [];
  for (const unitId of new Set(assessments.map((a) => a.unit_id as string))) for (const date of dates) {
    const a = assessments.find((x) => x.unit_id === unitId && x.effective_from <= date);
    const r = rates.find((x) => x.effective_from <= date)?.rates as RateTable | undefined;
    if (!a || !r) continue;
    const m = careMinutes({ low: a.low, medium: a.medium, high: a.high, one_to_one: a.one_to_one }, r);
    for (const kind of KINDS) out.push({ unitId, date, kind, directMinutes: m[kind].direct, indirectMinutes: m[kind].indirect });
  }
  return out;
}

export async function loadWeek(t: Tx, homeId: string, weekStart: ISODate) {
  const dates = weekDates(weekStart);
  const [h] = await t.q("select * from homes where id=$1", [homeId]);
  if (!h) throw notFound("That home");
  const home: HomeFacts = { id: h.id, name: h.name, careType: h.care_type, jurisdiction: h.jurisdiction, recordsFrom: h.records_from, maxWeekMinutes: h.max_week_minutes, checkRenewalMonths: h.check_renewal_months };
  const units = await t.q<{ id: string; name: string; beds: number }>("select id,name,beds from units where home_id=$1 and not archived order by sort,name", [homeId]);
  const rules = await t.q("select r.* from staffing_rules r join units u on u.id=r.unit_id where u.home_id=$1 and not u.archived", [homeId]);
  const templates = await t.q<Template>("select * from shift_templates where home_id=$1 and not archived order by array_position(array['early','late','night'],kind), start_min, name", [homeId]);
  const courses = await t.q("select code,name,severity,roles from courses where home_id=$1 and not archived order by sort", [homeId]);
  const staff = await loadStaff(t, homeId);
  const rows = await t.q("select * from shifts where home_id=$1 and shift_date between $2 and $3 order by shift_date,start_min,created_at,id", [homeId, addDays(weekStart, -2), addDays(weekStart, 8)]);
  const leave = await t.q(`select l.staff_id, l.from_date, l.to_date, l.kind from staff_leave l join staff s on s.id=l.staff_id
    where s.home_id=$1 and l.status='approved' and l.to_date>=$2 and l.from_date<=$3`, [homeId, addDays(weekStart, -112), dates[6]]);
  // Signed actual hours where they exist, planned hours where they don't, plus hours worked covering a colleague.
  const prior = await t.q(`select staff_id, sum(m)::int minutes from (
      select s.staff_id, case when so.id is null then ${PAID_SQL("s")} when so.outcome='worked' then so.paid_minutes else 0 end m
        from shifts s left join latest_signoffs so on so.shift_id=s.id where s.home_id=$1 and s.staff_id is not null and s.shift_date between $2 and $3
      union all select cover_staff_id, cover_minutes from latest_signoffs where home_id=$1 and cover_staff_id is not null and shift_date between $2 and $3
      union all select staff_id, paid_minutes from active_unplanned where home_id=$1 and shift_date between $2 and $4
    ) x group by staff_id`, [homeId, addDays(weekStart, -112), addDays(weekStart, -1), dates[6]]);
  const std = Object.fromEntries(KINDS.map((k) => {
    const tpl = templates.find((x) => x.kind === k && x.is_standard) ?? templates.find((x) => x.kind === k);
    const len = tpl ? (tpl.end_min <= tpl.start_min ? tpl.end_min + 1440 : tpl.end_min) - tpl.start_min - tpl.break_min : 480;
    return [k, len];
  })) as Record<ShiftKind, number>;
  const inWeek = (r: any) => r.shift_date >= dates[0] && r.shift_date <= dates[6];
  const input: WeekInput = {
    weekStart, home, units, standardShiftMinutes: std,
    rules: rules.map((r) => ({ unitId: r.unit_id, kind: r.kind, minStaff: r.min_staff, minRn: r.min_rn, minMedSenior: r.min_med_senior })),
    requirements: await requirementsFor(t, homeId, dates),
    courses: courses.map((c) => ({ code: c.code, name: c.name, severity: c.severity, roles: c.roles })),
    staff, shifts: rows.filter(inWeek).map(toShift), adjacentShifts: rows.filter((r) => !inWeek(r)).map(toShift),
    leave: leave.map((l) => ({ staffId: l.staff_id, from: l.from_date, to: l.to_date, kind: l.kind })),
    priorMinutes: Object.fromEntries(prior.map((p) => [p.staff_id, p.minutes])),
  };
  const overrides = await t.q<OverrideRow>(`select o.*, c.closed_at, c.note closure_note from overrides o left join override_closures c on c.override_id=o.id
    where o.home_id=$1 and o.week_start=$2`, [homeId, weekStart]);
  const [pub] = await t.q<{ id: string; version: number }>("select id,version from latest_publications where home_id=$1 and week_start=$2", [homeId, weekStart]);
  return { published: pub ?? null, home: h, input, units, templates, rows: rows.filter(inWeek), staff, overrides };
}
export type LoadedWeek = Awaited<ReturnType<typeof loadWeek>>;

export function assess(w: LoadedWeek, now = new Date()) {
  const result = evaluateWeek(w.input);
  const byPrint = new Map(w.overrides.map((o) => [o.fingerprint, o]));
  const started = new Set(w.published ? w.input.shifts.filter((s) => s.start <= now).map((s) => s.id) : []);
  // Once a published shift has begun it can't be taken off the rota, so a late-discovered problem has to be recorded and signed instead.
  const findings: FindingWithOverride[] = result.findings.map((f) => ({ ...f, overridable: f.overridable || (f.shiftIds.length > 0 && f.shiftIds.every((id) => started.has(id))), override: byPrint.get(f.fingerprint) ?? null }));
  return { ...result, findings, blockers: findings.filter((f) => f.severity === "red" && !f.override) };
}

/** True when a current or future published week no longer matches its snapshot: new warnings, cleared warnings or new overrides. */
export async function snapshotIsStale(t: Tx, w: LoadedWeek, findings: FindingWithOverride[], today: ISODate) {
  if (!w.published || addDays(w.input.weekStart, 6) < today) return false;
  const frozen = new Map((await t.q("select fingerprint,override_id from snap_findings where publication_id=$1", [w.published.id])).map((f) => [f.fingerprint, f.override_id]));
  return findings.length !== frozen.size || findings.some((f) => !frozen.has(f.fingerprint) || (f.override?.id ?? null) !== frozen.get(f.fingerprint));
}
