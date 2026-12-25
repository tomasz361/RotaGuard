import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, setDb, migrate, type Db } from "@/server/db";
import { seedDemo } from "@/server/demo";
import { createHome } from "@/server/setup";
import { loadWeek } from "@/server/week";
import type { Actor } from "@/server/rota";
import { clock, clockIssueCount, clockIssues, closePeriod, payrollPreview, reviewClock, signOff, variance, voidUnplanned } from "@/server/evidence";
import { generatePack, loadPack, packCsvs, packPdf } from "@/server/audit";
import { dashboard, expiries } from "@/server/queries";
import { addDays, mondayOf } from "@/domain/time";

const NOW = new Date("2026-06-17T11:00:00Z"), TODAY = "2026-06-17", WEEK = mondayOf(TODAY);
let d: Db, homeId: string, actor: Actor & { orgId: string }, home: any;
beforeAll(async () => {
  if (!process.env.TEST_DATABASE_URL) process.env.PGLITE_DIR = "memory://";
  d = await openDb(process.env.TEST_DATABASE_URL);
  if (d.kind === "postgres") await d.script("drop schema public cascade; create schema public");
  await migrate(d); setDb(d);
  ({ homeId, actor } = await seedDemo(d, NOW, undefined, "rowan"));
  [home] = await d.q("select * from homes where id=$1", [homeId]);
});
afterAll(() => d?.close());
const review = (i: Parameters<typeof reviewClock>[3], now = NOW) => d.tx((t) => reviewClock(t, actor, homeId, i, now));
const idle = async (skip = 0) => (await d.q("select id,first_name||' '||last_name \"name\" from staff where home_id=$1 and role='ancillary' order by employee_no offset $2 limit 1", [homeId, skip]))[0];

describe("dashboard gaps", () => {
  it("a week with no rota is red, never green", async () => {
    const id = await d.tx((t) => createHome(t, actor.orgId, "X", { name: "Empty", address: "", careType: "nursing", jurisdiction: "cqc", registrationNo: "", bedCount: 20 }, WEEK));
    const [h] = await d.q("select * from homes where id=$1", [id]), x = await dashboard(d, h, NOW);
    expect(x.shiftGaps).toMatchObject({ tone: "red", note: "This week has no rota" });
    expect(x.shiftGaps.open).toBeGreaterThan(0);
  });
  it("a filled, published week with a drafted next week is not red", async () => {
    const x = await dashboard(d, home, NOW);
    expect(x.weeks[0].openShifts).toBe(0);
    expect(x.shiftGaps.tone).toBe("amber");
  });
});

describe("DBS and PVG renewals", () => {
  it("appear 90 days ahead, on the home's own renewal policy", async () => {
    const s = await idle(2), of = async () => (await expiries(d, home, TODAY)).find((e) => e.staffId === s.id && /renewal/.test(e.what));
    const set = (date: string) => d.q("update staff set check_date=$2 where id=$1", [s.id, date]);
    await set("2023-09-15"); expect(await of()).toMatchObject({ expires: "2026-09-15", days: 90 });
    await set("2023-09-16"); expect(await of()).toBeUndefined();
    await set("2020-01-01"); expect((await of())!.days).toBeLessThan(0);
    await set("2025-06-01");
  });
});

describe("clock-ins to check", () => {
  it("lists an unrostered clock-in and turns it into signed hours everywhere they count", async () => {
    const [x] = await clockIssues(d, homeId, NOW);
    expect(x).toMatchObject({ linkedDate: null, shifts: [] });
    const day = addDays(TODAY, -1), before = (await variance(d, homeId, WEEK, WEEK))[0], paid = async () => (await payrollPreview(d, homeId, WEEK, TODAY)).lines.find((l) => l.staff.id === x.staffId)?.minutes.regular ?? 0;
    const was = await paid();
    expect((await payrollPreview(d, homeId, WEEK, TODAY)).unreviewed).toBe(1);
    await expect(review({ attendanceId: x.id, decision: "extra", note: "" })).rejects.toThrow(/short note/);
    await review({ attendanceId: x.id, decision: "extra", start: "09:00", end: "13:00", breakMin: 30, note: "Covered the kitchen." });
    expect(await clockIssueCount(d, homeId, NOW)).toBe(0);
    expect(await paid() - was).toBe(210);
    const after = (await variance(d, homeId, WEEK, WEEK))[0];
    expect([after.unplanned, after.worked - before.worked, after.planned - before.planned]).toEqual([210, 210, 0]);
    expect((await loadWeek(d, homeId, addDays(WEEK, 7))).input.priorMinutes[x.staffId]).toBeGreaterThanOrEqual(210);
    const { id } = await d.tx((t) => generatePack(t, actor, homeId, WEEK, WEEK, NOW)), pack = await loadPack(d, homeId, id);
    expect(pack.content.unplanned).toMatchObject([{ date: day, minutes: 210, note: "Covered the kitchen." }]);
    expect(packCsvs(pack)["7-unplanned-hours.csv"]).toContain("Covered the kitchen.");
    expect((await packPdf(pack)).length).toBeGreaterThan(1000);
    await expect(review({ attendanceId: x.id, decision: "dismiss", note: "again" })).rejects.toThrow(/already been dealt with/);
    await expect(d.q("update unplanned_work set paid_minutes=1")).rejects.toThrow(/append-only/);
    // Cancelling keeps the signed entry, stops it counting and asks for a new decision.
    const [w] = await d.q("select id from active_unplanned where staff_id=$1", [x.staffId]);
    await d.tx((t) => voidUnplanned(t, actor, homeId, w.id, "Wrong day", NOW));
    expect(await paid()).toBe(was);
    expect((await d.q("select count(*) n from unplanned_work where id=$1", [w.id]))[0].n).toBe(1);
    expect(await clockIssueCount(d, homeId, NOW)).toBe(1);
    await review({ attendanceId: x.id, decision: "dismiss", note: "Came in for a meeting, unpaid." });
    expect(await clockIssueCount(d, homeId, NOW)).toBe(0);
  });
  it("keeps a forgotten clock-out on the list after the person clocks in again", async () => {
    const s = await idle(1), at = (x: string) => d.tx((t) => clock(t, homeId, s.id, "kiosk", new Date(x)));
    await at("2026-06-15T08:00:00Z"); await at("2026-06-16T08:00:00Z"); await at("2026-06-16T12:00:00Z");
    const mine = (await clockIssues(d, homeId, NOW)).filter((x) => x.staffId === s.id);
    expect(mine.map((x) => x.clockOut === null)).toEqual([true, false]);
    await expect(review({ attendanceId: mine[0].id, decision: "extra", note: "Stayed on" })).rejects.toThrow(/time they finished/);
    await review({ attendanceId: mine[0].id, decision: "extra", start: "09:00", end: "17:00", breakMin: 0, note: "Stayed on" });
    await expect(review({ attendanceId: mine[1].id, decision: "extra", start: "09:00", end: "09:00", note: "Bad times" })).rejects.toThrow(/16 hours/);
    await review({ attendanceId: mine[1].id, decision: "dismiss", note: "Collected a payslip." });
  });
  it("won't pay the same hours twice", async () => {
    const [r] = await d.q("select so.shift_id,ss.staff_id,so.actual_start,so.shift_date from latest_signoffs so join latest_publications lp on lp.home_id=so.home_id join snap_shifts ss on ss.publication_id=lp.id and ss.shift_id=so.shift_id where so.home_id=$1 and so.outcome='worked' and ss.staff_id is not null and so.shift_date=$2 and ss.kind='early' limit 1", [homeId, addDays(WEEK, 0)]);
    const [a] = await d.q("insert into attendance(home_id,staff_id,clock_in,clock_out) values ($1,$2,$3::timestamptz+interval '1 hour',$3::timestamptz+interval '3 hours') returning id", [homeId, r.staff_id, r.actual_start]);
    await expect(review({ attendanceId: a.id, decision: "extra", note: "Overlaps" })).rejects.toThrow(/overlap a rostered shift/);
    await expect(review({ attendanceId: a.id, decision: "link", shiftId: r.shift_id, note: "" })).rejects.toThrow(/already has a clock-in/);
    await review({ attendanceId: a.id, decision: "dismiss", note: "Duplicate" });
    // Extra hours first, then named as a colleague's cover on the same day.
    const s = await idle(1), [other] = await d.q("select so.shift_id from latest_signoffs so where so.home_id=$1 and so.shift_date=$2 and so.outcome='worked' limit 1", [homeId, WEEK]);
    await expect(d.tx((t) => signOff(t, actor, homeId, [{ shiftId: other.shift_id, outcome: "sickness", note: "Ill", coverType: "bank", coverStaffId: s.id }], NOW))).rejects.toThrow(/paid twice/);
  });
  it("links a clock-in to the right rostered shift", async () => {
    const [a] = await d.q("select a.id,a.shift_id,a.staff_id from attendance a join latest_publications lp on lp.home_id=a.home_id join snap_shifts ss on ss.publication_id=lp.id and ss.shift_id=a.shift_id where a.home_id=$1 and a.clock_out is not null limit 1", [homeId]);
    await d.q("update attendance set shift_id=null where id=$1", [a.id]);
    const x = (await clockIssues(d, homeId, NOW)).find((i) => i.id === a.id)!;
    expect(x.shifts.map((s) => s.id)).toContain(a.shift_id);
    await review({ attendanceId: a.id, decision: "link", shiftId: a.shift_id, note: "" });
    expect((await d.q("select shift_id from attendance where id=$1", [a.id]))[0].shift_id).toBe(a.shift_id);
  });
  it("a pay period can't close while a clock-in is unexplained", async () => {
    const s = await idle(0), late = new Date("2026-06-30T12:00:00Z");
    await d.q("insert into attendance(home_id,staff_id,clock_in,clock_out) values ($1,$2,'2026-06-01T08:00Z','2026-06-01T10:00Z')", [homeId, s.id]);
    await expect(d.tx((t) => closePeriod(t, actor, homeId, "2026-06-01", "2026-06-07", late))).rejects.toThrow(/clock-in needs checking/);
    const x = (await clockIssues(d, homeId, late)).find((i) => i.staffId === s.id)!;
    await review({ attendanceId: x.id, decision: "extra", note: "Deep clean" }, late);
    await d.tx((t) => closePeriod(t, actor, homeId, "2026-06-01", "2026-06-07", late));
    const [w] = await d.q("select id from active_unplanned where staff_id=$1 and shift_date='2026-06-01'", [s.id]);
    await expect(d.tx((t) => voidUnplanned(t, actor, homeId, w.id, "Too late", late))).rejects.toThrow(/closed pay period/);
  });
});
