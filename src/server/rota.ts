import { evaluateWeek, newFindings, personFindings } from "@/domain/engine";
import { addDays, fmtDay, hhmm, shiftInstants, ukToday, weekDates, type ISODate } from "@/domain/time";
import { CARE_ROLES, KIND_LABEL, type Role } from "@/domain/types";
import { insertMany, type Tx } from "./db.ts";
import { AppError, notFound } from "./errors.ts";
import { sha256 } from "./crypto.ts";
import { assess, loadWeek, snapshotIsStale, toShift, type Template } from "./week.ts";

export interface Actor { id: string; name: string; jobTitle: string }
export interface Agency { name: string; worker: string; role: Role; pin?: string | null; medCompetent?: boolean }

export async function lockWeek(t: Tx, homeId: string, weekStart: ISODate) {
  await t.q("insert into rota_weeks(home_id,week_start) values ($1,$2) on conflict do nothing", [homeId, weekStart]);
  const [w] = await t.q("select * from rota_weeks where home_id=$1 and week_start=$2 for update", [homeId, weekStart]);
  const [p] = await t.q("select id,version from latest_publications where home_id=$1 and week_start=$2", [homeId, weekStart]);
  return { id: w.id as string, dirty: w.dirty as boolean, published: (p ?? null) as { id: string; version: number } | null };
}
const markDirty = (t: Tx, w: { id: string; published: unknown }) => w.published ? t.q("update rota_weeks set dirty=true where id=$1", [w.id]) : Promise.resolve([]);

function assertOpen(published: unknown, date: ISODate, startMin: number, endMin: number, now: Date) {
  if (published && shiftInstants(date, startMin, endMin).start <= now)
    throw new AppError(409, "This shift has already started on a published rota. Record what happened in Planned vs actual instead.");
}

export interface Placement { homeId: string; weekStart: ISODate; unitId: string; templateId: string; date: ISODate; staffId?: string | null; agency?: Agency | null }

export async function placeShift(t: Tx, p: Placement & { shiftId?: string }, now = new Date()) {
  if (p.date < p.weekStart || p.date > addDays(p.weekStart, 6)) throw new AppError(400, "That date is outside this rota week.");
  const wk = await lockWeek(t, p.homeId, p.weekStart);
  const w = await loadWeek(t, p.homeId, p.weekStart);
  const tpl = w.templates.find((x) => x.id === p.templateId);
  if (!tpl || !w.units.some((u) => u.id === p.unitId)) throw notFound("That unit or shift pattern");
  assertOpen(wk.published, p.date, tpl.start_min, tpl.end_min, now);
  const before = evaluateWeek(w.input).findings;
  let row: any;
  if (p.shiftId) {
    const old = w.rows.find((r) => r.id === p.shiftId);
    if (!old) throw notFound("That shift");
    assertOpen(wk.published, old.shift_date, old.start_min, old.end_min, now);
    [row] = await t.q("update shifts set unit_id=$2,template_id=$3,shift_date=$4,kind=$5,start_min=$6,end_min=$7,break_min=$8 where id=$1 returning *",
      [p.shiftId, p.unitId, tpl.id, p.date, tpl.kind, tpl.start_min, tpl.end_min, tpl.break_min]);
  } else {
    if (p.staffId && !w.staff.some((s) => s.id === p.staffId)) throw notFound("That staff member");
    if (!p.staffId && !p.agency) throw new AppError(400, "Choose a staff member or agency worker.");
    const a = p.staffId ? null : p.agency!;
    [row] = await t.q(`insert into shifts(home_id,week_id,unit_id,template_id,shift_date,kind,start_min,end_min,break_min,staff_id,agency_name,agency_worker,agency_role,agency_pin,agency_med_competent)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning *`,
      [p.homeId, wk.id, p.unitId, tpl.id, p.date, tpl.kind, tpl.start_min, tpl.end_min, tpl.break_min, p.staffId ?? null,
        a?.name ?? null, a?.worker ?? null, a?.role ?? null, a?.pin || null, a?.medCompetent ?? false]);
  }
  await markDirty(t, wk);
  const shift = toShift(row);
  const after = evaluateWeek({ ...w.input, shifts: [...w.input.shifts.filter((s) => s.id !== shift.id), shift] }).findings;
  // Report what this change caused, not every gap that already existed in the cell.
  const isCoverage = (f: { rule: string }) => f.rule === "UNDERSTAFFED" || f.rule === "CARE_HOURS_SHORT";
  return { shiftId: shift.id, warnings: newFindings(before, after).filter((f) => p.shiftId || !isCoverage(f)) };
}

export async function removeShift(t: Tx, homeId: string, shiftId: string, now = new Date()) {
  const [s] = await t.q("select s.*, w.week_start from shifts s join rota_weeks w on w.id=s.week_id where s.id=$1 and s.home_id=$2", [shiftId, homeId]);
  if (!s) throw notFound("That shift");
  const wk = await lockWeek(t, homeId, s.week_start);
  assertOpen(wk.published, s.shift_date, s.start_min, s.end_min, now);
  const w = await loadWeek(t, homeId, s.week_start);
  await t.q("delete from shifts where id=$1", [shiftId]);
  await markDirty(t, wk);
  const after = evaluateWeek({ ...w.input, shifts: w.input.shifts.filter((x) => x.id !== shiftId) }).findings;
  return { warnings: newFindings(evaluateWeek(w.input).findings, after) };
}

export async function copyPreviousWeek(t: Tx, homeId: string, weekStart: ISODate) {
  const wk = await lockWeek(t, homeId, weekStart);
  if (wk.published) throw new AppError(409, "This week is already published, so it can't be overwritten.");
  const [{ n }] = await t.q("select count(*) n from shifts where week_id=$1", [wk.id]);
  if (n) throw new AppError(409, "Clear this week first. Copying only fills an empty rota.");
  // Agency bookings are one-offs and leavers are gone, so neither is copied.
  const rows = await t.q(`insert into shifts(home_id,week_id,unit_id,template_id,shift_date,kind,start_min,end_min,break_min,staff_id)
    select s.home_id,$3,s.unit_id,s.template_id,s.shift_date+7,t.kind,t.start_min,t.end_min,t.break_min,s.staff_id
    from shifts s join shift_templates t on t.id=s.template_id join units u on u.id=s.unit_id join staff p on p.id=s.staff_id
    where s.home_id=$1 and s.shift_date between $2::date-7 and $2::date-1 and not t.archived and not u.archived
      and (p.leave_date is null or p.leave_date>=s.shift_date+7)
      and not exists (select 1 from staff_leave l where l.staff_id=p.id and l.status='approved' and s.shift_date+7 between l.from_date and l.to_date) returning id`, [homeId, weekStart, wk.id]);
  if (!rows.length) throw new AppError(409, "The previous week has no staff shifts to copy.");
  return { copied: rows.length };
}
export async function clearWeek(t: Tx, homeId: string, weekStart: ISODate) {
  const wk = await lockWeek(t, homeId, weekStart);
  if (wk.published) throw new AppError(409, "A published week can't be cleared. Move or remove individual shifts and publish the change.");
  return { removed: (await t.q("delete from shifts where week_id=$1 returning id", [wk.id])).length };
}

export async function signOverrides(t: Tx, actor: Actor, homeId: string, weekStart: ISODate, p: {
  fingerprints: string[]; reasonCode: string; mitigation: string; mitigationDue: ISODate; signedName: string;
}, now = new Date()) {
  await lockWeek(t, homeId, weekStart);
  const { findings } = assess(await loadWeek(t, homeId, weekStart), now);
  const rows = p.fingerprints.map((fp) => {
    const f = findings.find((x) => x.fingerprint === fp);
    if (!f) throw new AppError(409, "The rota has changed since this warning was shown. Refresh and check it again.");
    if (!f.overridable) throw new AppError(409, `This can't be overridden: ${f.message} Change the rota instead.`);
    return { home_id: homeId, week_start: weekStart, fingerprint: fp, rule: f.rule, severity: f.severity, finding: f.message, staff_id: f.staffId,
      reason_code: p.reasonCode, mitigation: p.mitigation, mitigation_due: p.mitigationDue, signed_by: actor.id, signed_name: p.signedName, signed_title: actor.jobTitle, signed_at: now };
  });
  await insertMany(t, "overrides", rows);
  return { signed: rows.length };
}

const SNAP = {
  snap_shifts: "shift_id", snap_credentials: "staff_id", snap_training: "staff_id,course_code", snap_coverage: "unit_id,shift_date,kind", snap_findings: "fingerprint",
} as const;
type SnapRows = Record<keyof typeof SNAP, Record<string, any>[]>;
const canon = (v: any): any => v instanceof Date ? v.toISOString() : Array.isArray(v) ? v.map(canon)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v ?? null;

/** SHA-256 over every frozen row, in a fixed order. Written with the publication and recomputed whenever a pack is built. */
export function snapshotDigest(home: unknown, rows: SnapRows) {
  const parts: unknown[] = [canon(home)];
  for (const [table, key] of Object.entries(SNAP) as [keyof typeof SNAP, string][]) {
    const id = (r: Record<string, any>) => key.split(",").map((k) => r[k]).join("|");
    parts.push([...rows[table]].sort((x, y) => (id(x) < id(y) ? -1 : 1)).map(canon));
  }
  return sha256(JSON.stringify(parts));
}
export async function readSnapshot(t: Tx, publicationId: string): Promise<SnapRows> {
  const out = {} as SnapRows;
  for (const table of Object.keys(SNAP) as (keyof typeof SNAP)[]) out[table] = await t.q(`select * from ${table} where publication_id=$1`, [publicationId]);
  return out;
}

export async function publishWeek(t: Tx, actor: Actor, homeId: string, weekStart: ISODate, now = new Date()) {
  const wk = await lockWeek(t, homeId, weekStart);
  const w = await loadWeek(t, homeId, weekStart);
  if (!w.rows.length) throw new AppError(409, "Add at least one shift before publishing.");
  const a = assess(w, now);
  if (wk.published && !wk.dirty && !(await snapshotIsStale(t, w, a.findings, ukToday(now)))) throw new AppError(409, "Nothing has changed since this week was last published.");
  if (a.blockers.length) throw new AppError(409, `${a.blockers.length} red ${a.blockers.length === 1 ? "warning needs" : "warnings need"} fixing or overriding before this rota can be published.`,
    { blockers: a.blockers.map((b) => ({ rule: b.rule, message: b.message, fingerprint: b.fingerprint, overridable: b.overridable })) });
  const h = w.home;
  const home = { name: h.name, address: h.address, care_type: h.care_type, jurisdiction: h.jurisdiction, registration_no: h.registration_no, bed_count: h.bed_count };
  const id = crypto.randomUUID(), version = (wk.published?.version ?? 0) + 1;
  const unit = new Map(w.units.map((u) => [u.id, u.name]));
  const staff = new Map(w.staff.map((s) => [s.id, s]));
  const tplName = new Map((await t.q("select id,name from shift_templates where home_id=$1", [homeId])).map((x) => [x.id, x.name]));

  const snapShifts = w.rows.map((r) => {
    const s = toShift(r), p = r.staff_id ? staff.get(r.staff_id)! : null;
    return { publication_id: id, shift_id: r.id, shift_date: r.shift_date, kind: r.kind, unit_id: r.unit_id, unit_name: unit.get(r.unit_id) ?? "Archived unit", template_name: tplName.get(r.template_id),
      start_at: s.start, end_at: s.end, break_min: r.break_min, paid_minutes: s.paidMinutes, staff_id: r.staff_id, person_name: p?.name ?? r.agency_worker, employee_no: p?.employeeNo ?? null,
      person_role: p?.role ?? r.agency_role, employment: p ? p.employmentType : "agency", agency_name: r.agency_name, agency_pin: r.agency_pin };
  });
  // Everyone employed that week is frozen, not only those on shift, so the matrix an inspector sees is complete.
  const employed = w.staff.filter((s) => s.startDate <= addDays(weekStart, 6) && (!s.leaveDate || s.leaveDate >= weekStart));
  const raw = new Map((await t.q("select id,wtd_opt_out_date from staff where home_id=$1", [homeId])).map((r) => [r.id, r]));
  const sup = await t.q(`select distinct on (v.staff_id,v.kind) v.staff_id,v.kind,v.held_on,v.next_due from supervisions v join staff s on s.id=v.staff_id where s.home_id=$1 order by v.staff_id,v.kind,v.held_on desc,v.recorded_at desc`, [homeId]);
  const supOf = (sid: string, k: string) => sup.find((x) => x.staff_id === sid && x.kind === k);
  const latest = await t.q(`select distinct on (tr.staff_id,c.code) tr.staff_id,c.code,tr.completed_on,tr.expires_on from training_records tr join courses c on c.id=tr.course_id
    where c.home_id=$1 order by tr.staff_id,c.code,tr.expires_on desc`, [homeId]);
  const trained = new Map(latest.map((x) => [`${x.staff_id}|${x.code}`, x]));

  const creds = employed.map((s) => ({ publication_id: id, staff_id: s.id, name: s.name, employee_no: s.employeeNo, role: s.role, employment_type: s.employmentType,
    contracted_minutes: s.contractedMinutes, wtd_opt_out: s.wtdOptOut, wtd_opt_out_date: raw.get(s.id)?.wtd_opt_out_date ?? null, nmc_pin: s.nmcPin, nmc_expiry: s.nmcExpiry,
    sssc_number: s.ssscNumber, sssc_expiry: s.ssscExpiry, check_type: s.checkType, check_date: s.checkDate,
    supervision_on: supOf(s.id, "supervision")?.held_on ?? null, supervision_due: supOf(s.id, "supervision")?.next_due ?? null,
    appraisal_on: supOf(s.id, "appraisal")?.held_on ?? null, appraisal_due: supOf(s.id, "appraisal")?.next_due ?? null,
    week_minutes: a.staffWeek[s.id].minutes, average_minutes: a.staffWeek[s.id].averageMinutes, reference_weeks: a.staffWeek[s.id].referenceWeeks }));
  const training = employed.flatMap((s) => w.input.courses.filter((c) => c.roles.includes(s.role)).map((c) => ({ publication_id: id, staff_id: s.id, course_code: c.code, course_name: c.name,
    completed_on: trained.get(`${s.id}|${c.code}`)?.completed_on ?? null, expires_on: trained.get(`${s.id}|${c.code}`)?.expires_on ?? null })));
  const cover = a.coverage.map((c) => ({ publication_id: id, unit_id: c.unitId, unit_name: unit.get(c.unitId), shift_date: c.date, kind: c.kind, required: c.required, assigned: c.assigned,
    required_minutes: c.requiredMinutes, assigned_minutes: c.assignedMinutes, min_rn: c.minRn, rn: c.rn, min_med_senior: c.minMedSenior, med_senior: c.medSenior }));
  const finds = a.findings.map((f) => ({ publication_id: id, fingerprint: f.fingerprint, rule: f.rule, severity: f.severity, message: f.message, reference: f.reference, shift_date: f.date, override_id: f.override?.id ?? null }));

  // The publication row is append-only too, so the hash is computed before anything is written.
  const digest = snapshotDigest(home, { snap_shifts: snapShifts, snap_credentials: creds, snap_training: training, snap_coverage: cover, snap_findings: finds });
  await insertMany(t, "publications", [{ id, home_id: homeId, week_start: weekStart, version, published_by: actor.id, published_name: actor.name, published_at: now, home: JSON.stringify(home), sha256: digest }]);
  await insertMany(t, "snap_shifts", snapShifts);
  await insertMany(t, "snap_credentials", creds);
  await insertMany(t, "snap_training", training);
  await insertMany(t, "snap_coverage", cover);
  await insertMany(t, "snap_findings", finds);
  await t.q("update rota_weeks set dirty=false where id=$1", [wk.id]);
  return { publicationId: id, version, sha256: digest, shifts: snapShifts.length, staff: creds.length, warnings: a.findings.length };
}

/** Staff who could take a gap with no red warning of their own, best fit first. */
export async function findCover(t: Tx, homeId: string, weekStart: ISODate, unitId: string, templateId: string, date: ISODate) {
  const w = await loadWeek(t, homeId, weekStart);
  const tpl = w.templates.find((x) => x.id === templateId);
  if (!tpl || !weekDates(weekStart).includes(date)) throw notFound("That shift pattern");
  const base = evaluateWeek(w.input);
  const { start, end } = shiftInstants(date, tpl.start_min, tpl.end_min);
  const out: { id: string; name: string; role: Role; employmentType: string; sameUnit: boolean; weekMinutes: number; contractedMinutes: number; averageMinutes: number; hasEmail: boolean; ambers: string[] }[] = [];
  for (const s of w.staff) {
    if (!CARE_ROLES.includes(s.role) || s.startDate > date || (s.leaveDate && s.leaveDate < date)) continue;
    const trial = { id: "trial", unitId, kind: tpl.kind, date, start, end, paidMinutes: (+end - +start) / 60_000 - tpl.break_min, staffId: s.id, agency: null };
    const r = evaluateWeek({ ...w.input, staff: [s], shifts: [...w.input.shifts.filter((x) => x.staffId === s.id), trial], units: [], requirements: [], rules: [], home: { ...w.input.home, careType: "residential" } });
    const own = newFindings(base.findings, personFindings(r.findings, s.id));
    if (own.some((f) => f.severity === "red")) continue;
    const week = r.staffWeek[s.id];
    out.push({ id: s.id, name: s.name, role: s.role, employmentType: s.employmentType, sameUnit: s.unitId === unitId, weekMinutes: week.minutes, contractedMinutes: s.contractedMinutes,
      averageMinutes: week.averageMinutes, hasEmail: !!s.email, ambers: own.map((f) => f.message) });
  }
  const spare = (x: (typeof out)[number]) => x.contractedMinutes - x.weekMinutes;
  return out.sort((a, b) => Number(b.sameUnit) - Number(a.sameUnit) || a.ambers.length - b.ambers.length || spare(b) - spare(a)).slice(0, 12);
}
export const describeSlot = (tpl: Template, date: ISODate, unit: string) => `${KIND_LABEL[tpl.kind]} shift on ${unit}, ${fmtDay(date)}, ${hhmm(tpl.start_min)} to ${hhmm(tpl.end_min)}`;
