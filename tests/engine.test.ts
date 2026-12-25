import { describe, expect, it } from "vitest";
import { evaluateWeek, type WeekInput } from "@/domain/engine";
import { addDays, addMonths, shiftInstants, minutesBetween, ukInstant } from "@/domain/time";
import type { RuleCode, ShiftFacts, ShiftKind, StaffFacts } from "@/domain/types";
import { careMinutes, headcount, STARTER_RATES } from "@/domain/acuity";

const W = "2026-06-01"; // a Monday
const TIMES: Record<ShiftKind, [number, number]> = { early: [420, 870], late: [840, 1290], night: [1275, 435] };
let n = 0;
const shift = (staffId: string | null, day: number, kind: ShiftKind, o: Partial<ShiftFacts> & { times?: [number, number] } = {}): ShiftFacts => {
  const date = addDays(W, day), [a, b] = o.times ?? TIMES[kind], { start, end } = shiftInstants(date, a, b);
  return { id: `s${++n}`, unitId: "u1", kind, date, start, end, paidMinutes: minutesBetween(start, end) - 30, staffId, agency: null, ...o };
};
const person = (id: string, o: Partial<StaffFacts> = {}): StaffFacts => ({ id, name: id, role: "care_assistant", employmentType: "permanent", contractedMinutes: 2250, startDate: "2020-01-01", leaveDate: null, wtdOptOut: false,
  nmcPin: null, nmcExpiry: null, ssscNumber: null, ssscExpiry: null, checkType: "DBS", checkDate: "2025-01-01", training: { MEDICATION: "2027-01-01", MOVING: "2027-01-01" }, ...o });
const nurse = (id: string, o: Partial<StaffFacts> = {}) => person(id, { role: "registered_nurse", nmcPin: "12A3456E", nmcExpiry: "2027-01-01", ...o });
const input = (o: Partial<WeekInput> = {}, home: Partial<WeekInput["home"]> = {}): WeekInput => ({
  weekStart: W, home: { id: "h", name: "H", careType: "nursing", jurisdiction: "cqc", recordsFrom: "2020-01-01", maxWeekMinutes: 3600, checkRenewalMonths: 36, ...home },
  units: [{ id: "u1", name: "Willow" }], rules: [], requirements: [], standardShiftMinutes: { early: 420, late: 420, night: 570 },
  courses: [{ code: "MOVING", name: "Moving & Handling", severity: "red", roles: ["care_assistant"] }], staff: [], shifts: [], adjacentShifts: [], leave: [], priorMinutes: {}, ...o });
const get = (i: WeekInput, rule: RuleCode) => evaluateWeek(i).findings.filter((f) => f.rule === rule);

describe("safe staffing and skill mix", () => {
  const rules = [{ unitId: "u1", kind: "early" as const, minStaff: 3, minRn: 1, minMedSenior: 1 }];
  const staff = [nurse("rn"), person("sc", { role: "senior_carer" }), person("ca")];
  const full = () => [shift("rn", 0, "early"), shift("sc", 0, "early"), shift("ca", 0, "early")];
  const mon = (i: WeekInput) => evaluateWeek(i).findings.filter((f) => f.date === W && f.kind === "early").map((f) => f.rule);
  it("passes a fully staffed shift", () => expect(mon(input({ rules, staff, shifts: full() }))).toEqual([]));
  it("removing the nurse raises missing-nurse and understaffed", () => expect(mon(input({ rules, staff, shifts: full().slice(1) })).sort()).toEqual(["NO_REGISTERED_NURSE", "UNDERSTAFFED"]));
  it("removing the medication-competent senior is flagged", () => expect(mon(input({ rules, staff, shifts: full().filter((s) => s.staffId !== "sc") }))).toContain("NO_MED_COMPETENT_SENIOR"));
  it("a senior whose medication training has lapsed does not count", () =>
    expect(mon(input({ rules, staff: [staff[0], person("sc", { role: "senior_carer", training: { MEDICATION: "2026-05-31" } }), staff[2]], shifts: full() }))).toContain("NO_MED_COMPETENT_SENIOR"));
  it("a nurse with an expired PIN does not count as nurse cover", () =>
    expect(evaluateWeek(input({ rules, staff: [nurse("rn", { nmcExpiry: "2026-05-31" }), ...staff.slice(1)], shifts: full() })).findings.filter((f) => f.date === W).map((f) => f.rule)).toEqual(expect.arrayContaining(["NO_REGISTERED_NURSE", "NMC_INVALID"])));
  it("a nursing home is flagged when nobody set a nurse minimum; a residential home is not", () => {
    const i = { staff: [person("ca")], shifts: [shift("ca", 0, "early")] };
    expect(get(input(i), "NO_REGISTERED_NURSE")).toHaveLength(21);
    expect(get(input(i, { careType: "residential" }), "NO_REGISTERED_NURSE")).toHaveLength(0);
  });
  it("ancillary staff and managers never count towards care numbers", () => expect(mon(input({ rules, staff: [...staff, person("k", { role: "ancillary" })], shifts: [...full().slice(0, 2), shift("k", 0, "early")] }))).toContain("UNDERSTAFFED"));
  it("acuity raises the required headcount above the minimum", () => {
    const m = careMinutes({ low: 0, medium: 10, high: 10, one_to_one: 0 }, STARTER_RATES);
    expect(m.early).toEqual({ direct: 1500, indirect: 300 });
    expect(headcount(1800, 420)).toBe(5);
    const r = evaluateWeek(input({ rules, staff, shifts: full(), requirements: [{ unitId: "u1", date: W, kind: "early", directMinutes: 1500, indirectMinutes: 300 }] }));
    expect(r.coverage.find((c) => c.date === W && c.kind === "early")).toMatchObject({ required: 5, assigned: 3 });
  });
  it("flags enough heads but too few care hours", () => {
    const short = full().map((s) => ({ ...s, paidMinutes: 240 }));
    expect(mon(input({ rules, staff, shifts: short, requirements: [{ unitId: "u1", date: W, kind: "early", directMinutes: 1000, indirectMinutes: 200 }] }))).toEqual(["CARE_HOURS_SHORT"]);
  });
});

describe("working time", () => {
  const one = (shifts: ShiftFacts[], o: Partial<StaffFacts> = {}, more: Partial<WeekInput> = {}) => input({ staff: [person("p", o)], shifts, ...more });
  it("exactly 11 hours' rest is allowed and one minute less is not", () => {
    const next = (start: number) => [shift("p", 0, "late", { times: [840, 1290] }), shift("p", 1, "early", { times: [start, start + 300] })];
    expect(get(one(next(510)), "REST_UNDER_11H")).toHaveLength(0);
    expect(get(one(next(509)), "REST_UNDER_11H")).toHaveLength(1);
  });
  it("checks rest across the week boundary in both directions", () => {
    expect(get(one([shift("p", 0, "early")], {}, { adjacentShifts: [shift("p", -1, "late")] }), "REST_UNDER_11H")).toHaveLength(1);
    expect(get(one([shift("p", 6, "late")], {}, { adjacentShifts: [shift("p", 7, "early")] }), "REST_UNDER_11H")).toHaveLength(1);
    expect(get(one([], {}, { adjacentShifts: [shift("p", 7, "late"), shift("p", 8, "early")] }), "REST_UNDER_11H")).toHaveLength(0);
  });
  it("blocks overlapping shifts and can't be overridden", () => expect(get(one([shift("p", 0, "early"), shift("p", 0, "late")]), "DOUBLE_BOOKED")[0]).toMatchObject({ severity: "red", overridable: false }));
  const week = (count: number, paid: number) => Array.from({ length: count }, (_, d) => shift("p", d, "early", { paidMinutes: paid }));
  it("a single week over 48h is amber while the average is fine", () => {
    const i = one(week(6, 500), {}, { priorMinutes: { p: 16 * 35 * 60 } });
    expect(get(i, "WEEK_OVER_48H")[0].severity).toBe("amber");
    expect(get(i, "WTD_AVERAGE_OVER_48H")).toHaveLength(0);
  });
  it("a 17-week average over 48h is red, exactly 48h is not, and an opt-out clears it", () => {
    const at = (extra: number) => one(week(6, 480), {}, { priorMinutes: { p: 16 * 48 * 60 + extra } });
    expect(get(at(0), "WTD_AVERAGE_OVER_48H")).toHaveLength(0);
    expect(get(at(17), "WTD_AVERAGE_OVER_48H")[0].severity).toBe("red");
    expect(evaluateWeek(one(week(6, 500), { wtdOptOut: true, }, { priorMinutes: { p: 16 * 60 * 60 } })).findings.filter((f) => f.rule.startsWith("W"))).toHaveLength(0);
  });
  it("averages a new starter over the weeks since they started", () => {
    const r = evaluateWeek(one(week(6, 500), { startDate: addDays(W, -7) }, { priorMinutes: { p: 3000 } }));
    expect(r.staffWeek.p).toEqual({ minutes: 3000, averageMinutes: 3000, referenceWeeks: 2 });
    expect(r.findings.some((f) => f.rule === "WTD_AVERAGE_OVER_48H")).toBe(true);
  });
  it("leave shortens the reference period instead of hiding long hours", () => {
    const i = one(week(6, 480), {}, { priorMinutes: { p: 14 * 50 * 60 }, leave: [{ staffId: "p", from: addDays(W, -14), to: addDays(W, -1), kind: "annual" }] });
    expect(evaluateWeek(i).staffWeek.p.referenceWeeks).toBe(15);
    expect(get(i, "WTD_AVERAGE_OVER_48H")).toHaveLength(1);
  });
});

describe("credentials are tested on the date of each shift", () => {
  it("an NMC expiry midweek flags only the later shifts", () => {
    const s = [shift("rn", 0, "early"), shift("rn", 2, "early"), shift("rn", 3, "early")];
    const f = get(input({ staff: [nurse("rn", { nmcExpiry: addDays(W, 2) })], shifts: s }), "NMC_INVALID");
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ shiftIds: [s[2].id], overridable: false });
  });
  it("needs SSSC in Scotland only, with six months' grace for new starters", () => {
    const i = (o: Partial<StaffFacts>, j: "ci" | "cqc") => get(input({ staff: [person("p", o)], shifts: [shift("p", 0, "early")] }, { jurisdiction: j }), "SSSC_INVALID");
    expect(i({}, "cqc")).toHaveLength(0);
    expect(i({}, "ci")[0].severity).toBe("red");
    expect(i({ startDate: "2026-03-01" }, "ci")[0].severity).toBe("amber");
    expect(i({ ssscNumber: "1", ssscExpiry: "2026-05-01" }, "ci")[0].severity).toBe("red");
  });
  it("flags lapsed training, missing checks and leave", () => {
    const f = evaluateWeek(input({ staff: [person("p", { training: {}, checkDate: null })], shifts: [shift("p", 0, "early")], leave: [{ staffId: "p", from: W, to: W, kind: "annual" }] })).findings.map((x) => x.rule);
    expect(f).toEqual(expect.arrayContaining(["TRAINING_LAPSED", "CRIMINAL_CHECK_MISSING", "ON_LEAVE"]));
  });
});

describe("determinism and time", () => {
  it("gives the same answer whatever order the facts arrive in", () => {
    const staff = [nurse("a"), person("b"), person("c", { training: {} })], shifts = [shift("a", 0, "early"), shift("b", 0, "late"), shift("b", 1, "early"), shift("c", 3, "night")];
    const x = evaluateWeek(input({ staff, shifts })), y = evaluateWeek(input({ staff: [...staff].reverse(), shifts: [...shifts].reverse() }));
    expect(y.findings).toEqual(x.findings);
  });
  it("moving a shift changes the fingerprint, so an old override stops applying", () => {
    const a = shift("p", 0, "late"), b = shift("p", 1, "early"), staff = [person("p")];
    const before = get(input({ staff, shifts: [a, b] }), "REST_UNDER_11H")[0].fingerprint;
    const moved = { ...b, start: new Date(+b.start - 30 * 60_000) };
    expect(get(input({ staff, shifts: [a, moved] }), "REST_UNDER_11H")[0].fingerprint).not.toBe(before);
  });
  it("handles clock changes on night shifts", () => {
    const len = (d: string) => { const { start, end } = shiftInstants(d, 1275, 435); return minutesBetween(start, end); };
    expect(len("2026-06-01")).toBe(600);
    expect(len("2026-03-28")).toBe(540);
    expect(len("2026-10-24")).toBe(660);
    expect(ukInstant("2026-07-01", 540).toISOString()).toBe("2026-07-01T08:00:00.000Z");
  });
  it("keeps month arithmetic inside the month", () => expect([addMonths("2024-02-29", 12), addMonths("2026-01-31", 1), addMonths("2026-12-15", 1)]).toEqual(["2025-02-28", "2026-02-28", "2027-01-15"]));
});
