import { addDays, addMonths, daysBetween, fmtDate, fmtDay, hours, minutesBetween, weekDates, type ISODate } from "./time.ts";
import {
  CARE_ROLES, KIND_LABEL, KINDS, ROLE_LABEL,
  type CourseFacts, type Coverage, type Finding, type HomeFacts, type LeaveFacts, type Requirement, type RuleCode,
  type Severity, type ShiftFacts, type ShiftKind, type StaffFacts, type UnitFacts, type UnitRule, type WeekEvaluation,
} from "./types.ts";

export const MED_COURSE = "MEDICATION";
const REST_MIN = 11 * 60;
const WTD_WEEK = 48 * 60;
export const WTD_WEEKS = 17;

export interface WeekInput {
  weekStart: ISODate;
  home: HomeFacts;
  units: UnitFacts[];
  rules: UnitRule[];
  requirements: Requirement[];
  /** Paid minutes of a standard shift of each kind; turns care hours into a headcount. */
  standardShiftMinutes: Record<ShiftKind, number>;
  courses: CourseFacts[];
  staff: StaffFacts[];
  shifts: ShiftFacts[];
  /** Shifts in the days either side of the week, for rest and overlap checks across the boundary. */
  adjacentShifts: ShiftFacts[];
  leave: LeaveFacts[];
  /** Minutes worked (or still planned) in the 16 weeks before this one. */
  priorMinutes: Record<string, number>;
}

export const nmcValid = (s: StaffFacts, on: ISODate) => !!s.nmcPin && !!s.nmcExpiry && s.nmcExpiry >= on;
export const trainingValid = (s: StaffFacts, code: string, on: ISODate) => !!s.training[code] && s.training[code] >= on;
/** SSSC registration covers Scottish care staff; nurses there practise on their NMC registration. */
export const needsSssc = (home: Pick<HomeFacts, "jurisdiction">, role: StaffFacts["role"]) =>
  home.jurisdiction === "ci" && (role === "senior_carer" || role === "care_assistant" || role === "manager");

/**
 * Every staffing and working-time rule in RotaGuard runs here. The function is pure: the same facts
 * always give the same findings, with no clock, database, network or language-model access.
 */
export function evaluateWeek(input: WeekInput): WeekEvaluation {
  const { home, weekStart } = input;
  const dates = weekDates(weekStart);
  const weekEnd = dates[6];
  const staffById = new Map(input.staff.map((s) => [s.id, s]));
  const unitName = new Map(input.units.map((u) => [u.id, u.name]));
  const findings: Finding[] = [];
  const coverage: Coverage[] = [];
  const staffWeek: WeekEvaluation["staffWeek"] = {};
  const cqc = home.jurisdiction === "cqc";
  const staffingRef = cqc ? "CQC Regulation 18(1)" : "Health and Care (Staffing) (Scotland) Act 2019, s.7";
  const trainingRef = cqc ? "CQC Regulation 18(2)(a)" : "Health and Care (Staffing) (Scotland) Act 2019, s.8";

  const add = (rule: RuleCode, severity: Severity, message: string, reference: string, at: {
    staffId?: string; unitId?: string; date: ISODate; kind?: ShiftKind; shifts?: ShiftFacts[]; key?: string | number; overridable?: boolean;
  }) => {
    const shifts = [...(at.shifts ?? [])].sort((a, b) => a.id.localeCompare(b.id));
    findings.push({
      rule, severity, message, reference, overridable: at.overridable ?? true,
      staffId: at.staffId ?? null, unitId: at.unitId ?? null, date: at.date, kind: at.kind ?? null, shiftIds: shifts.map((s) => s.id),
      fingerprint: [rule, severity, at.staffId ?? "-", at.unitId ?? "-", at.date, at.kind ?? "-",
        shifts.map((s) => `${s.id}@${s.start.toISOString()}/${s.end.toISOString()}`).join(","), at.key ?? "-"].join("|"),
    });
  };

  // ---- Coverage: headcount, assessed care hours, nurse cover, medication competence ----
  const cell = (u: string, d: ISODate, k: ShiftKind) => `${u}|${d}|${k}`;
  const byCell = Map.groupBy(input.shifts, (s) => cell(s.unitId, s.date, s.kind));
  const reqByCell = new Map(input.requirements.map((r) => [cell(r.unitId, r.date, r.kind), r]));
  const ruleByUnit = new Map(input.rules.map((r) => [`${r.unitId}|${r.kind}`, r]));

  const isRn = (s: ShiftFacts) => {
    if (s.agency) return s.agency.role === "registered_nurse" && !!s.agency.pin;
    const p = s.staffId ? staffById.get(s.staffId) : undefined;
    return !!p && p.role === "registered_nurse" && nmcValid(p, s.date);
  };
  const isMedSenior = (s: ShiftFacts) => {
    if (s.agency) return s.agency.role === "senior_carer" && s.agency.medCompetent;
    const p = s.staffId ? staffById.get(s.staffId) : undefined;
    return !!p && p.role === "senior_carer" && trainingValid(p, MED_COURSE, s.date);
  };
  const isCare = (s: ShiftFacts) => {
    const role = s.agency?.role ?? (s.staffId ? staffById.get(s.staffId)?.role : undefined);
    return !!role && CARE_ROLES.includes(role);
  };

  for (const date of dates) for (const kind of KINDS) {
    let homeRn = 0, homeMinRn = 0, homeAssigned = 0;
    for (const unit of input.units) {
      const rule = ruleByUnit.get(`${unit.id}|${kind}`) ?? { minStaff: 0, minRn: 0, minMedSenior: 0 };
      const req = reqByCell.get(cell(unit.id, date, kind));
      const requiredMinutes = req ? req.directMinutes + req.indirectMinutes : 0;
      const care = (byCell.get(cell(unit.id, date, kind)) ?? []).filter(isCare);
      const std = Math.max(1, input.standardShiftMinutes[kind]);
      const required = Math.max(rule.minStaff, Math.ceil(requiredMinutes / std));
      const c: Coverage = {
        unitId: unit.id, date, kind, required, assigned: care.length, requiredMinutes,
        assignedMinutes: care.reduce((n, s) => n + s.paidMinutes, 0),
        minRn: home.careType === "nursing" ? rule.minRn : 0, rn: care.filter(isRn).length,
        minMedSenior: rule.minMedSenior, medSenior: care.filter(isMedSenior).length,
      };
      coverage.push(c);
      homeRn += c.rn; homeMinRn += c.minRn; homeAssigned += c.assigned;
      const where = `${unit.name}, ${fmtDay(date)} ${KIND_LABEL[kind]}`;
      const at = { unitId: unit.id, date, kind };
      if (c.assigned < required) {
        const short = required - c.assigned;
        add("UNDERSTAFFED", "red", `${where}: ${short} care staff short (${c.assigned} of ${required}).`, staffingRef, { ...at, key: `${c.assigned}/${required}` });
      } else if (c.assignedMinutes < requiredMinutes) {
        add("CARE_HOURS_SHORT", "amber", `${where}: ${hours(c.assignedMinutes)}h rostered against ${hours(requiredMinutes)}h assessed need.`, staffingRef,
          { ...at, key: `${c.assignedMinutes}/${requiredMinutes}` });
      }
      if (c.rn < c.minRn) add("NO_REGISTERED_NURSE", "red", `${where}: ${c.rn} of ${c.minRn} registered nurses with a valid NMC PIN.`, staffingRef, { ...at, key: `${c.rn}/${c.minRn}` });
      if (c.medSenior < c.minMedSenior) add("NO_MED_COMPETENT_SENIOR", "red",
        `${where}: ${c.medSenior} of ${c.minMedSenior} senior carers with current medication training.`, staffingRef, { ...at, key: `${c.medSenior}/${c.minMedSenior}` });
    }
    // A nursing home needs a nurse on every shift even if no single unit has been given a nurse minimum.
    if (home.careType === "nursing" && homeMinRn === 0 && homeRn === 0) {
      add("NO_REGISTERED_NURSE", "red", `Whole home, ${fmtDay(date)} ${KIND_LABEL[kind]}: no registered nurse on shift.`, staffingRef, { date, kind, key: homeAssigned });
    }
  }

  // ---- Per person ----
  const mine = Map.groupBy(input.shifts.filter((s) => s.staffId), (s) => s.staffId!);
  const adjacent = Map.groupBy(input.adjacentShifts.filter((s) => s.staffId), (s) => s.staffId!);
  for (const p of input.staff) {
    const shifts = (mine.get(p.id) ?? []).sort((a, b) => +a.start - +b.start);
    const minutes = shifts.reduce((n, s) => n + s.paidMinutes, 0);

    // Reg 4 WTR 1998: average over 17 weeks, or since starting if shorter. Weeks before RotaGuard held records are not counted as zero.
    const recordsStart = p.startDate > home.recordsFrom ? p.startDate : home.recordsFrom;
    const windowStart = addDays(weekStart, -7 * (WTD_WEEKS - 1));
    const from = recordsStart > windowStart ? recordsStart : windowStart;
    const windowDays = Math.max(7, daysBetween(from, weekEnd) + 1);
    // Leave days are excluded days, so they shorten the reference period instead of diluting the average.
    let leaveDays = 0;
    for (const l of input.leave) if (l.staffId === p.id) {
      const a = l.from > from ? l.from : from, b = l.to < weekEnd ? l.to : weekEnd;
      if (a <= b) leaveDays += daysBetween(a, b) + 1;
    }
    const referenceWeeks = Math.max(1, (windowDays - leaveDays) / 7);
    const averageMinutes = Math.round(((input.priorMinutes[p.id] ?? 0) + minutes) / referenceWeeks);
    staffWeek[p.id] = { minutes, averageMinutes, referenceWeeks: Math.round(referenceWeeks * 10) / 10 };
    if (!shifts.length) continue;

    const last = shifts[shifts.length - 1];
    if (!p.wtdOptOut) {
      if (averageMinutes > WTD_WEEK) {
        add("WTD_AVERAGE_OVER_48H", "red", `${p.name}: averaging ${hours(averageMinutes)}h a week over ${hours(referenceWeeks * 60)} weeks with no opt-out signed.`,
          "Working Time Regulations 1998, reg. 4", { staffId: p.id, date: last.date, shifts, key: averageMinutes });
      } else if (minutes > WTD_WEEK) {
        add("WEEK_OVER_48H", "amber", `${p.name}: ${hours(minutes)}h this week with no opt-out signed (17-week average ${hours(averageMinutes)}h).`,
          "Working Time Regulations 1998, reg. 4", { staffId: p.id, date: last.date, shifts, key: minutes });
      }
    }
    if (minutes > home.maxWeekMinutes) {
      add("WEEK_OVER_LIMIT", "amber", `${p.name}: ${hours(minutes)}h this week, over the home's ${hours(home.maxWeekMinutes)}h limit.`,
        "Home policy", { staffId: p.id, date: last.date, shifts, key: minutes });
    }

    const timeline = [...shifts, ...(adjacent.get(p.id) ?? [])].sort((a, b) => +a.start - +b.start);
    const inWeek = new Set(shifts.map((s) => s.id));
    for (let i = 1; i < timeline.length; i++) {
      const a = timeline[i - 1], b = timeline[i];
      if (!inWeek.has(a.id) && !inWeek.has(b.id)) continue;
      const at = inWeek.has(b.id) ? b : a;
      const gap = minutesBetween(a.end, b.start);
      const where = { staffId: p.id, unitId: at.unitId, date: at.date, kind: at.kind, shifts: [a, b] };
      if (gap < 0) add("DOUBLE_BOOKED", "red", `${p.name}: overlapping shifts on ${fmtDay(b.date)}.`, "Rota integrity", { ...where, overridable: false });
      else if (gap < REST_MIN) add("REST_UNDER_11H", "red", `${p.name}: ${hours(gap)}h rest between ${fmtDay(a.date)} ${KIND_LABEL[a.kind]} and ${fmtDay(b.date)} ${KIND_LABEL[b.kind]}.`,
        "Working Time Regulations 1998, reg. 10", where);
    }

    const outside = shifts.filter((s) => s.date < p.startDate || (p.leaveDate && s.date > p.leaveDate));
    if (outside.length) add("NOT_EMPLOYED", "red", `${p.name}: rostered outside employment dates (${fmtDate(p.startDate)} to ${p.leaveDate ? fmtDate(p.leaveDate) : "present"}).`,
      "Rota integrity", { staffId: p.id, date: outside[0].date, shifts: outside, overridable: false });
    const onLeave = shifts.filter((s) => input.leave.some((l) => l.staffId === p.id && s.date >= l.from && s.date <= l.to));
    if (onLeave.length) add("ON_LEAVE", "red", `${p.name}: on approved leave on ${onLeave.map((s) => fmtDay(s.date)).join(", ")}.`,
      "Rota integrity", { staffId: p.id, date: onLeave[0].date, shifts: onLeave });

    // Credentials are tested on the date of each shift, so an expiry midway through the week flags only the later shifts.
    if (p.role === "registered_nurse") {
      const bad = shifts.filter((s) => !nmcValid(p, s.date));
      if (bad.length) add("NMC_INVALID", "red", p.nmcPin && p.nmcExpiry ? `${p.name}: NMC registration expired ${fmtDate(p.nmcExpiry)}.` : `${p.name}: no NMC PIN and expiry on file.`,
        "Nursing and Midwifery Order 2001", { staffId: p.id, date: bad[0].date, shifts: bad, key: p.nmcExpiry ?? "none", overridable: false });
    }
    if (needsSssc(home, p.role)) {
      const bad = shifts.filter((s) => !p.ssscNumber || !p.ssscExpiry || p.ssscExpiry < s.date);
      if (bad.length) {
        const newStarter = !p.ssscNumber && addMonths(p.startDate, 6) > bad[bad.length - 1].date;
        add("SSSC_INVALID", newStarter ? "amber" : "red",
          p.ssscNumber && p.ssscExpiry ? `${p.name}: SSSC registration expired ${fmtDate(p.ssscExpiry)}.`
            : newStarter ? `${p.name}: SSSC registration not yet recorded (new starter, due by ${fmtDate(addMonths(p.startDate, 6))}).` : `${p.name}: no SSSC registration on file.`,
          "SSSC registration rules", { staffId: p.id, date: bad[0].date, shifts: bad, key: p.ssscExpiry ?? "none" });
      }
    }
    if (!p.checkDate) {
      add("CRIMINAL_CHECK_MISSING", "red", `${p.name}: no ${p.checkType} check date on file.`, cqc ? "CQC Regulation 19 and Schedule 3" : "Protection of Vulnerable Groups (Scotland) Act 2007",
        { staffId: p.id, date: shifts[0].date, shifts });
    } else {
      const due = addMonths(p.checkDate, home.checkRenewalMonths);
      const late = shifts.filter((s) => s.date > due);
      if (late.length) add("CRIMINAL_CHECK_RENEWAL", "amber", `${p.name}: ${p.checkType} check from ${fmtDate(p.checkDate)} passed the home's ${home.checkRenewalMonths}-month renewal point.`,
        "Home policy", { staffId: p.id, date: late[0].date, shifts: late, key: p.checkDate });
    }
    for (const c of input.courses) {
      if (!c.roles.includes(p.role)) continue;
      const bad = shifts.filter((s) => !trainingValid(p, c.code, s.date));
      if (bad.length) add("TRAINING_LAPSED", c.severity, p.training[c.code] ? `${p.name}: ${c.name} expired ${fmtDate(p.training[c.code])}.` : `${p.name}: ${c.name} not completed.`,
        trainingRef, { staffId: p.id, date: bad[0].date, shifts: bad, key: `${c.code}:${p.training[c.code] ?? "none"}` });
    }
  }

  const unnamed = input.shifts.filter((s) => s.agency?.role === "registered_nurse" && !s.agency.pin);
  for (const s of unnamed) add("AGENCY_PIN_MISSING", "red", `${s.agency!.worker} (${s.agency!.name}): NMC PIN not recorded for ${unitName.get(s.unitId)}, ${fmtDay(s.date)}.`,
    "Nursing and Midwifery Order 2001", { unitId: s.unitId, date: s.date, kind: s.kind, shifts: [s], overridable: false });

  findings.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "red" ? -1 : 1) || a.date.localeCompare(b.date) || a.fingerprint.localeCompare(b.fingerprint));
  return { findings, coverage, staffWeek };
}

export const newFindings = (before: Finding[], after: Finding[]) => {
  const seen = new Set(before.map((f) => f.fingerprint));
  return after.filter((f) => !seen.has(f.fingerprint));
};
/** Findings about the person rather than the unit's numbers; these decide whether someone can cover a shift. */
export const personFindings = (f: Finding[], staffId: string) => f.filter((x) => x.staffId === staffId);
export { ROLE_LABEL };
