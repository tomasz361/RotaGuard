import { addDays, mondayOf, parseHhmm, ukInstant, ukLocal, ukToday, minutesBetween, type ISODate } from "@/domain/time";
import { buildPayroll, DEFAULT_PAYROLL, type PayrollConfig, type SignedShift } from "@/domain/payroll";
import type { Tx } from "./db.ts";
import { insertMany } from "./db.ts";
import { AppError, notFound } from "./errors.ts";
import type { Actor } from "./rota.ts";

/** Shifts on the current published version of each week. */
export const PUBLISHED = `select ss.*, lp.week_start, lp.version from latest_publications lp join snap_shifts ss on ss.publication_id=lp.id where lp.home_id=$1`;

export interface SignOff {
  shiftId: string; outcome: "worked" | "sickness" | "no_show" | "cancelled"; start?: string; end?: string; breakMin?: number;
  coverType?: "none" | "bank" | "agency"; coverStaffId?: string | null; coverName?: string; coverAgency?: string; coverMinutes?: number; note?: string;
}
export async function signOff(t: Tx, actor: Actor, homeId: string, items: SignOff[], now = new Date()) {
  const found = await t.q(`${PUBLISHED} and ss.shift_id = any($2::uuid[])`, [homeId, items.map((i) => i.shiftId)]);
  const [{ closed }] = await t.q("select max(to_date) closed from pay_periods where home_id=$1", [homeId]);
  const prior = new Map((await t.q("select shift_id, max(revision) r from signoffs where shift_id = any($1::uuid[]) group by shift_id", [items.map((i) => i.shiftId)])).map((x) => [x.shift_id, Number(x.r)]));
  const rows = [];
  for (const i of items) {
    const s = found.find((x) => x.shift_id === i.shiftId);
    if (!s) throw new AppError(409, "Only shifts on a published rota can be signed off.");
    if (closed && s.shift_date <= closed) throw new AppError(409, "That shift falls in a closed pay period, so its hours can't be changed.");
    if (new Date(s.start_at) > now) throw new AppError(409, "That shift hasn't started yet.");
    const worked = i.outcome === "worked";
    if (worked && new Date(s.end_at) > now) throw new AppError(409, "That shift hasn't finished yet.");
    let start: Date | null = null, end: Date | null = null, brk = 0, paid = 0;
    if (worked) {
      // A time more than 12 hours before the planned one belongs to the following day (night shifts).
      const near = (hm: string, planned: Date) => {
        let at = ukInstant(s.shift_date, parseHhmm(hm));
        while (+planned - +at > 12 * 3_600_000) at = new Date(+at + 86_400_000);
        while (+at - +planned > 12 * 3_600_000) at = new Date(+at - 86_400_000);
        return at;
      };
      start = i.start ? near(i.start, new Date(s.start_at)) : new Date(s.start_at);
      end = i.end ? near(i.end, new Date(s.end_at)) : new Date(s.end_at);
      brk = i.breakMin ?? s.break_min;
      paid = minutesBetween(start, end) - brk;
      if (end <= start || paid < 0) throw new AppError(400, `${s.person_name}: the finish time must be after the start time and longer than the break.`);
    }
    const cover = worked ? "none" : i.coverType ?? "none";
    let coverName = i.coverName?.trim() || null;
    if (cover === "bank") {
      const [p] = i.coverStaffId ? await t.q("select first_name||' '||last_name n from staff where id=$1 and home_id=$2", [i.coverStaffId, homeId]) : [];
      if (!p) throw new AppError(400, "Choose who covered the shift.");
      if (i.coverStaffId === s.staff_id) throw new AppError(400, "The person who was absent can't also be the cover.");
      const [extra] = await t.q("select 1 from active_unplanned where staff_id=$1 and shift_date=$2", [i.coverStaffId, s.shift_date]);
      if (extra) throw new AppError(409, `${p.n} already has unplanned hours signed for that day. Cancel those first, so the same hours aren't paid twice.`);
      coverName = p.n;
    }
    if (cover === "agency" && (!coverName || !i.coverAgency?.trim())) throw new AppError(400, "Enter the agency and the worker's name.");
    if (!worked && !i.note?.trim()) throw new AppError(400, `${s.person_name}: add a short note explaining what happened.`);
    rows.push({ home_id: homeId, shift_id: s.shift_id, publication_id: s.publication_id, shift_date: s.shift_date, revision: (prior.get(s.shift_id) ?? 0) + 1, outcome: i.outcome,
      actual_start: start, actual_end: end, break_min: brk, paid_minutes: paid, cover_type: cover, cover_staff_id: cover === "bank" ? i.coverStaffId : null, cover_name: cover === "none" ? null : coverName,
      cover_agency: cover === "agency" ? i.coverAgency!.trim() : null, cover_minutes: cover === "none" ? 0 : i.coverMinutes ?? s.paid_minutes, note: i.note?.trim() ?? "",
      signed_by: actor.id, signed_name: actor.name, signed_at: now });
  }
  await insertMany(t, "signoffs", rows);
  return { signed: rows.length };
}

export interface VarianceWeek { week: ISODate; planned: number; worked: number; bank: number; agency: number; sickness: number; noShow: number; uncovered: number; shifts: number; signed: number; unplanned: number }
/** Planned against actual, week by week. Reads only frozen snapshots and signed records. */
export async function variance(t: Tx, homeId: string, from: ISODate, to: ISODate): Promise<VarianceWeek[]> {
  const rows = await t.q(`select p.week_start week,
      sum(p.paid_minutes)::int planned, count(*)::int shifts, count(so.id)::int signed,
      coalesce(sum(so.paid_minutes) filter (where p.employment='permanent'),0)::int worked,
      (coalesce(sum(so.paid_minutes) filter (where p.employment='bank'),0)+coalesce(sum(so.cover_minutes) filter (where so.cover_type='bank'),0))::int bank,
      (coalesce(sum(so.paid_minutes) filter (where p.employment='agency'),0)+coalesce(sum(so.cover_minutes) filter (where so.cover_type='agency'),0))::int agency,
      coalesce(sum(p.paid_minutes) filter (where so.outcome='sickness'),0)::int sickness,
      coalesce(sum(p.paid_minutes) filter (where so.outcome='no_show'),0)::int no_show,
      coalesce(sum(greatest(p.paid_minutes-so.cover_minutes,0)) filter (where so.outcome in ('sickness','no_show','cancelled')),0)::int uncovered
    from (${PUBLISHED} and lp.week_start between $2 and $3) p left join latest_signoffs so on so.shift_id=p.shift_id group by p.week_start order by p.week_start`, [homeId, from, to]);
  const out = rows.map(({ no_show, ...r }) => ({ ...r, noShow: no_show, unplanned: 0 }) as VarianceWeek);
  // Signed hours outside the published rota count as worked, and are also shown separately.
  for (const x of await t.q("select shift_date,employment,paid_minutes from active_unplanned where home_id=$1 and shift_date between $2 and $3", [homeId, from, addDays(to, 6)])) {
    const week = mondayOf(x.shift_date);
    let row = out.find((r) => r.week === week);
    if (!row) out.push(row = { week, planned: 0, worked: 0, bank: 0, agency: 0, sickness: 0, noShow: 0, uncovered: 0, shifts: 0, signed: 0, unplanned: 0 });
    row.unplanned += x.paid_minutes;
    row[x.employment === "bank" ? "bank" : "worked"] += x.paid_minutes;
  }
  return out.sort((a, b) => a.week.localeCompare(b.week));
}

// ---- Clock-in (module 13) ----
export async function clock(t: Tx, homeId: string, staffId: string, source: "kiosk" | "mobile", now = new Date()) {
  // Serialises double taps and two devices used at once.
  await t.q("select id from staff where id=$1 for update", [staffId]);
  const [open] = await t.q("select * from attendance where staff_id=$1 and clock_out is null and not needs_review", [staffId]);
  if (open) {
    const mins = minutesBetween(new Date(open.clock_in), now);
    if (mins < 2) return { action: "in" as const, at: new Date(open.clock_in), duplicate: true };
    if (mins <= 16 * 60) {
      await t.q("update attendance set clock_out=$2 where id=$1", [open.id, now]);
      return { action: "out" as const, at: now, duplicate: false, since: new Date(open.clock_in) };
    }
    // Forgotten clock-out: keep the entry for the manager and start a new one.
    await t.q("update attendance set needs_review=true where id=$1", [open.id]);
  }
  const [last] = await t.q("select * from attendance where staff_id=$1 and clock_out is not null order by clock_out desc limit 1", [staffId]);
  if (last && minutesBetween(new Date(last.clock_out), now) < 2) return { action: "out" as const, at: new Date(last.clock_out), duplicate: true };
  const [shift] = await t.q(`select x.shift_id, x.unit_name, x.start_at, x.end_at from (${PUBLISHED}) x where x.staff_id=$2 and x.start_at - interval '2 hours' <= $3 and x.end_at > $3
    and not exists (select 1 from attendance a where a.staff_id=$2 and a.shift_id=x.shift_id) order by abs(extract(epoch from (x.start_at-$3::timestamptz))) limit 1`, [homeId, staffId, now]);
  await t.q("insert into attendance(home_id,staff_id,shift_id,clock_in,source) values ($1,$2,$3,$4,$5)", [homeId, staffId, shift?.shift_id ?? null, now, source]);
  return { action: "in" as const, at: now, duplicate: false, shift: shift ? { unit: shift.unit_name as string, start: new Date(shift.start_at), end: new Date(shift.end_at) } : null };
}

/** Clock-ins nobody has accounted for: no matching rostered shift, or never clocked out. $1 is the home, $2 the current time. */
const TO_REVIEW = `from attendance a join staff s on s.id=a.staff_id where a.home_id=$1 and a.reviewed_at is null and (
    (a.shift_id is null and (a.clock_out is not null or a.needs_review or a.clock_in<$2::timestamptz-interval '16 hours'))
    or (a.shift_id is not null and a.clock_out is null and (a.needs_review or a.clock_in<$2::timestamptz-interval '16 hours') and not exists (select 1 from signoffs so where so.shift_id=a.shift_id)))`;
export interface ClockIssue { id: string; staffId: string; name: string; clockIn: Date; clockOut: Date | null; linkedDate: ISODate | null; shifts: { id: string; date: ISODate; unit: string; start: Date; end: Date }[] }
export async function clockIssueCount(t: Tx, homeId: string, now = new Date()) { return Number((await t.q(`select count(*) n ${TO_REVIEW}`, [homeId, now]))[0].n); }
export async function clockIssues(t: Tx, homeId: string, now = new Date()): Promise<ClockIssue[]> {
  const rows = await t.q(`select a.*,s.first_name||' '||s.last_name "name" ${TO_REVIEW} order by a.clock_in`, [homeId, now]);
  const out: ClockIssue[] = [];
  for (const r of rows) {
    const shifts = await t.q(`select x.shift_id,x.shift_date,x.unit_name,x.start_at,x.end_at from (${PUBLISHED}) x where x.staff_id=$2 and x.start_at between $3::timestamptz-interval '24 hours' and $3::timestamptz+interval '24 hours'
      and x.start_at<=$4 and not exists (select 1 from attendance a where a.staff_id=$2 and a.shift_id=x.shift_id) order by x.start_at`, [homeId, r.staff_id, r.clock_in, now]);
    const [linked] = r.shift_id ? await t.q(`select x.shift_date from (${PUBLISHED}) x where x.shift_id=$2`, [homeId, r.shift_id]) : [];
    out.push({ id: r.id, staffId: r.staff_id, name: r.name, clockIn: new Date(r.clock_in), clockOut: r.clock_out ? new Date(r.clock_out) : null, linkedDate: linked?.shift_date ?? null,
      shifts: r.shift_id ? [] : shifts.map((s) => ({ id: s.shift_id, date: s.shift_date, unit: s.unit_name, start: new Date(s.start_at), end: new Date(s.end_at) })) });
  }
  return out;
}

export interface ReviewClock { attendanceId: string; decision: "link" | "extra" | "dismiss"; shiftId?: string | null; unitId?: string | null; start?: string; end?: string; breakMin?: number; note: string }
/** A manager's decision on one of those clock-ins. Extra hours are signed records that feed payroll, the 17-week average and the audit pack. */
export async function reviewClock(t: Tx, actor: Actor, homeId: string, i: ReviewClock, now = new Date()) {
  const [a] = await t.q("select * from attendance where id=$1 and home_id=$2 for update", [i.attendanceId, homeId]);
  if (!a) throw notFound("That clock-in");
  if (a.reviewed_at) throw new AppError(409, "That clock-in has already been dealt with.");
  if (a.shift_id && i.decision !== "dismiss") throw new AppError(409, "That clock-in already belongs to a rostered shift. Sign off the shift instead.");
  const done = (shiftId: string | null = a.shift_id) => t.q("update attendance set reviewed_by=$2,reviewed_at=$3,review_note=$4,shift_id=$5,needs_review=(needs_review or clock_out is null) where id=$1", [a.id, actor.name, now, i.note.trim(), shiftId]);
  if (i.decision === "dismiss") {
    if (i.note.trim().length < 3) throw new AppError(400, "Add a short note saying why these hours aren't needed.");
    await done();
    return { decision: i.decision };
  }
  if (i.decision === "link") {
    const [s] = i.shiftId ? await t.q(`select x.shift_id,x.start_at from (${PUBLISHED}) x where x.shift_id=$2 and x.staff_id=$3`, [homeId, i.shiftId, a.staff_id]) : [];
    if (!s || Math.abs(+new Date(s.start_at) - +new Date(a.clock_in)) > 24 * 3_600_000) throw new AppError(400, "Choose one of this person's shifts from around that time.");
    const [taken] = await t.q("select 1 from attendance where staff_id=$1 and shift_id=$2", [a.staff_id, s.shift_id]);
    if (taken) throw new AppError(409, "That shift already has a clock-in.");
    await done(s.shift_id);
    return { decision: i.decision };
  }
  if (i.note.trim().length < 3) throw new AppError(400, "Add a short note saying why the extra hours were worked.");
  const day = ukLocal(new Date(a.clock_in)).date;
  const start = i.start ? ukInstant(day, parseHhmm(i.start)) : new Date(a.clock_in);
  let end: Date;
  if (i.end) { end = ukInstant(day, parseHhmm(i.end)); if (end <= start) end = ukInstant(day, parseHhmm(i.end) + 1440); }
  else if (a.clock_out) end = new Date(a.clock_out);
  else throw new AppError(400, "Enter the time they finished.");
  const brk = i.breakMin ?? 0, paid = minutesBetween(start, end) - brk;
  if (end > now) throw new AppError(400, "The finish time is in the future.");
  if (paid <= 0) throw new AppError(400, "The finish time must be after the start time and longer than the break.");
  if (paid > 16 * 60) throw new AppError(400, "That's more than 16 hours. Check the start and finish times.");
  await assertPeriodOpen(t, homeId, day);
  const [s] = await t.q("select *,first_name||' '||last_name \"name\" from staff where id=$1 for update", [a.staff_id]);
  // The same hours must never be paid twice, however they were first recorded.
  const [rostered] = await t.q(`select 1 from (${PUBLISHED}) x left join latest_signoffs so on so.shift_id=x.shift_id where x.staff_id=$2 and coalesce(so.outcome,'worked')='worked'
    and coalesce(so.actual_start,x.start_at)<$4 and coalesce(so.actual_end,x.end_at)>$3`, [homeId, a.staff_id, start, end]);
  if (rostered) throw new AppError(409, "These hours overlap a rostered shift. Link the clock-in to that shift, or change the times.");
  const [covering] = await t.q("select 1 from latest_signoffs where home_id=$1 and cover_staff_id=$2 and shift_date=$3", [homeId, a.staff_id, day]);
  if (covering) throw new AppError(409, `${s.name} is already signed as covering a colleague that day, so those hours are counted. Choose "No extra hours" instead.`);
  const [twice] = await t.q("select 1 from active_unplanned where staff_id=$1 and start_at<$3 and end_at>$2", [a.staff_id, start, end]);
  if (twice) throw new AppError(409, "Extra hours are already signed for that time.");
  const [u] = i.unitId ? await t.q("select id,name from units where id=$1 and home_id=$2", [i.unitId, homeId]) : [];
  if (i.unitId && !u) throw notFound("That unit");
  await insertMany(t, "unplanned_work", [{ home_id: homeId, staff_id: a.staff_id, attendance_id: a.id, person_name: s.name, employment: s.employment_type, unit_id: u?.id ?? null, unit_name: u?.name ?? "Whole home",
    shift_date: day, start_at: start, end_at: end, break_min: brk, paid_minutes: paid, note: i.note.trim(), signed_by: actor.id, signed_name: actor.name, signed_at: now }]);
  await done();
  return { decision: i.decision, minutes: paid };
}
export async function voidUnplanned(t: Tx, actor: Actor, homeId: string, workId: string, note: string, now = new Date()) {
  const [w] = await t.q("select * from active_unplanned where id=$1 and home_id=$2", [workId, homeId]);
  if (!w) throw notFound("Those extra hours");
  await assertPeriodOpen(t, homeId, w.shift_date);
  await insertMany(t, "unplanned_voids", [{ work_id: workId, note: note.trim(), voided_name: actor.name, voided_at: now }]);
  // The clock-in goes back on the list so that it still gets an answer.
  await t.q("update attendance set reviewed_by=null,reviewed_at=null,review_note='' where id=$1", [w.attendance_id]);
}
export async function assertPeriodOpen(t: Tx, homeId: string, from: ISODate) {
  const [c] = await t.q("select 1 from pay_periods where home_id=$1 and to_date>=$2", [homeId, from]);
  if (c) throw new AppError(409, "These dates fall in a closed pay period.");
}

// ---- Payroll (module 14) ----
export async function payrollPreview(t: Tx, homeId: string, from: ISODate, to: ISODate) {
  const [h] = await t.q("select payroll_config from homes where id=$1", [homeId]);
  if (!h) throw notFound("That home");
  const cfg: PayrollConfig = { ...DEFAULT_PAYROLL, ...h.payroll_config };
  const staff = (await t.q("select id,employee_no,first_name,last_name,contracted_minutes,employment_type,rate_pence from staff where home_id=$1 order by last_name,first_name", [homeId]))
    .map((s) => ({ id: s.id, employeeNo: s.employee_no, firstName: s.first_name, lastName: s.last_name, contractedMinutes: s.contracted_minutes, employmentType: s.employment_type, ratePence: s.rate_pence }));
  const rows = await t.q(`select p.staff_id,p.shift_date,p.start_at,p.end_at,p.paid_minutes planned,p.employment,so.* from (${PUBLISHED} and ss.shift_date between $2 and $3) p
    left join (select shift_id sid,outcome,actual_start,actual_end,paid_minutes actual,cover_type,cover_staff_id,cover_minutes from latest_signoffs) so on so.sid=p.shift_id`, [homeId, mondayOf(from), to]);
  const shifts: SignedShift[] = [];
  let unsigned = 0;
  for (const r of rows) {
    if (!r.outcome) { if (r.shift_date >= from) unsigned++; continue; }
    if (r.staff_id && r.outcome === "worked") shifts.push({ staffId: r.staff_id, date: r.shift_date, start: new Date(r.actual_start), end: new Date(r.actual_end), paidMinutes: r.actual, outcome: "worked" });
    if (r.staff_id && r.outcome === "sickness") shifts.push({ staffId: r.staff_id, date: r.shift_date, start: new Date(r.start_at), end: new Date(r.end_at), paidMinutes: r.planned, outcome: "sickness" });
    if (r.cover_type === "bank" && r.cover_staff_id) shifts.push({ staffId: r.cover_staff_id, date: r.shift_date, start: new Date(r.start_at), end: new Date(r.end_at), paidMinutes: r.cover_minutes, outcome: "worked" });
  }
  for (const x of await t.q("select * from active_unplanned where home_id=$1 and shift_date between $2 and $3", [homeId, mondayOf(from), to]))
    shifts.push({ staffId: x.staff_id, date: x.shift_date, start: new Date(x.start_at), end: new Date(x.end_at), paidMinutes: x.paid_minutes, outcome: "worked" });
  const [{ n: unreviewed }] = await t.q(`select count(*) n from attendance where home_id=$1 and shift_id is null and reviewed_at is null and (clock_in at time zone 'Europe/London')::date between $2 and $3`, [homeId, from, to]);
  const leave = (await t.q(`select l.* from staff_leave l join staff s on s.id=l.staff_id where s.home_id=$1 and l.status='approved' and l.kind='annual' and l.to_date>=$2 and l.from_date<=$3`, [homeId, from, to]))
    .map((l) => ({ staffId: l.staff_id, from: l.from_date, to: l.to_date, minutes: l.minutes }));
  return { lines: buildPayroll(from, to, staff, shifts, leave, cfg), unsigned, unreviewed: Number(unreviewed), config: cfg };
}
export async function closePeriod(t: Tx, actor: Actor, homeId: string, from: ISODate, to: ISODate, now = new Date()) {
  await t.q("select id from homes where id=$1 for update", [homeId]);
  if (to >= ukToday(now)) throw new AppError(409, "A pay period can be closed the day after it ends.");
  const [clash] = await t.q("select 1 from pay_periods where home_id=$1 and from_date<=$3 and to_date>=$2", [homeId, from, to]);
  if (clash) throw new AppError(409, "These dates overlap a pay period that is already closed.");
  const p = await payrollPreview(t, homeId, from, to);
  if (p.unsigned) throw new AppError(409, `${p.unsigned} ${p.unsigned === 1 ? "shift still needs" : "shifts still need"} signing off in Planned vs actual.`);
  if (p.unreviewed) throw new AppError(409, `${p.unreviewed} ${p.unreviewed === 1 ? "clock-in needs" : "clock-ins need"} checking in Planned vs actual, so nobody is underpaid.`);
  if (!p.lines.length) throw new AppError(409, "There are no signed hours in this period.");
  const [r] = await t.q("insert into pay_periods(home_id,from_date,to_date,lines,config,closed_name,closed_at) values ($1,$2,$3,$4,$5,$6,$7) returning id",
    [homeId, from, to, JSON.stringify(p.lines), JSON.stringify(p.config), actor.name, now]);
  return { id: r.id as string };
}
