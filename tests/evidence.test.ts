import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, setDb, migrate, type Db } from "@/server/db";
import { seedDemo, DEMO } from "@/server/demo";
import { assess, loadWeek } from "@/server/week";
import { clearWeek, copyPreviousWeek, findCover, placeShift, publishWeek, readSnapshot, removeShift, signOverrides, snapshotDigest, type Actor } from "@/server/rota";
import { clock, closePeriod, payrollPreview, signOff, variance } from "@/server/evidence";
import { generatePack, loadPack, packCsvs, packPdf, packZip } from "@/server/audit";
import { dashboard } from "@/server/queries";
import { summaryFacts, templateSummary, unknownNumbers, writeSummary } from "@/server/summary";
import { addDays, mondayOf } from "@/domain/time";

// Runs on in-memory PGlite, or on a real server when TEST_DATABASE_URL is set.
const NOW = new Date("2026-06-17T11:00:00Z"), WEEK = mondayOf("2026-06-17"), NEXT = addDays(WEEK, 7);
let d: Db, homeId: string, actor: Actor;
beforeAll(async () => {
  if (!process.env.TEST_DATABASE_URL) process.env.PGLITE_DIR = "memory://";
  d = await openDb(process.env.TEST_DATABASE_URL);
  if (d.kind === "postgres") await d.script("drop schema public cascade; create schema public");
  await migrate(d); setDb(d);
  ({ homeId, actor } = await seedDemo(d, NOW, undefined, "rowan"));
});
afterAll(() => d?.close());
const fixDraft = async () => d.tx(async (t) => {
  // Work the draft the way a manager would: fix what can be fixed with agency, override the rest.
  for (let i = 0; i < 80; i++) {
    const w = await loadWeek(t, homeId, NEXT), a = assess(w);
    const b = a.blockers[0];
    if (!b) return;
    if (["NO_REGISTERED_NURSE", "NO_MED_COMPETENT_SENIOR", "UNDERSTAFFED"].includes(b.rule)) {
      const role = b.rule === "NO_REGISTERED_NURSE" ? "registered_nurse" : b.rule === "NO_MED_COMPETENT_SENIOR" ? "senior_carer" : "care_assistant";
      await placeShift(t, { homeId, weekStart: NEXT, unitId: b.unitId!, templateId: w.templates.find((x) => x.kind === b.kind)!.id, date: b.date, agency: { name: "Agency", worker: `Worker ${i}`, role, pin: "12A3456E", medCompetent: true } }, NOW);
    } else if (b.overridable) await signOverrides(t, actor, homeId, NEXT, { fingerprints: [b.fingerprint], reasonCode: "MANAGER_COVER", mitigation: "Compensatory rest given on Friday.", mitigationDue: addDays(NEXT, 5), signedName: actor.name }, NOW);
    else for (const s of b.shiftIds) await removeShift(t, homeId, s, NOW);
  }
  throw new Error("Draft could not be made publishable");
});

describe("publishing", () => {
  it("refuses a rota with unresolved red warnings and writes nothing", async () => {
    await expect(d.tx((t) => publishWeek(t, actor, homeId, NEXT, NOW))).rejects.toMatchObject({ status: 409 });
    expect(await d.q("select 1 from publications where week_start=$1", [NEXT])).toHaveLength(0);
  });
  it("removing a nurse is reported straight away by the server", async () => {
    const w = await loadWeek(d, homeId, NEXT);
    const rn = w.rows.find((r) => w.staff.find((s) => s.id === r.staff_id)?.role === "registered_nurse")!;
    const r = await d.tx(async (t) => { const x = await removeShift(t, homeId, rn.id, NOW); return x; }).catch((e) => e);
    if (r instanceof Error) throw r;
    expect(r.warnings.map((f: any) => f.rule)).toContain("NO_REGISTERED_NURSE");
  });
  it("warns on a short turnaround when the shift is assigned", async () => {
    const w = await loadWeek(d, homeId, NEXT), late = w.templates.find((x) => x.kind === "late")!, early = w.templates.find((x) => x.kind === "early")!;
    const free = w.staff.find((s) => s.role === "care_assistant" && !w.rows.some((r) => r.staff_id === s.id && r.shift_date <= addDays(NEXT, 2)) && !w.input.leave.some((l) => l.staffId === s.id && l.to >= NEXT)) ?? w.staff.find((s) => s.role === "ancillary")!;
    const ids: string[] = [];
    const place = (date: string, templateId: string) => d.tx((t) => placeShift(t, { homeId, weekStart: NEXT, unitId: w.units[0].id, templateId, date, staffId: free.id }, NOW)).then((r) => { ids.push(r.shiftId); return r; });
    await place(addDays(NEXT, 0), late.id);
    expect((await place(addDays(NEXT, 1), early.id)).warnings.map((f) => f.rule)).toContain("REST_UNDER_11H");
    for (const s of ids) await d.tx((t) => removeShift(t, homeId, s, NOW));
  });
  it("freezes staff records at the moment of publication", async () => {
    await fixDraft();
    const p = await d.tx((t) => publishWeek(t, actor, homeId, NEXT, NOW));
    expect(p.version).toBe(1);
    const [before] = await d.q("select staff_id,name,nmc_expiry from snap_credentials where publication_id=$1 and role='registered_nurse' limit 1", [p.publicationId]);
    await d.q("update staff set last_name='Changed', nmc_expiry='2020-01-01' where id=$1", [before.staff_id]);
    await d.q("delete from training_records where staff_id=$1", [before.staff_id]);
    expect((await d.q("select staff_id,name,nmc_expiry from snap_credentials where publication_id=$1 and staff_id=$2", [p.publicationId, before.staff_id]))[0]).toEqual(before);
    expect((await d.q("select 1 from snap_training where publication_id=$1 and staff_id=$2 and expires_on is not null", [p.publicationId, before.staff_id])).length).toBeGreaterThan(0);
    const [row] = await d.q("select home,sha256 from publications where id=$1", [p.publicationId]);
    expect(snapshotDigest(row.home, await readSnapshot(d, p.publicationId))).toBe(row.sha256);
    await expect(d.tx((t) => publishWeek(t, actor, homeId, NEXT, NOW))).rejects.toThrow(/Nothing has changed/);
  });
  it("the database itself refuses to alter evidence", async () => {
    for (const sql of ["update snap_shifts set person_name='x'", "delete from snap_credentials", "update publications set sha256='x'", "delete from overrides", "update signoffs set paid_minutes=0", "truncate snap_training"])
      await expect(d.q(sql)).rejects.toThrow(/append-only|foreign key/);
  });
  it("won't move a shift that has started on a published rota", async () => {
    const [s] = await d.q("select id from shifts where home_id=$1 and shift_date=$2 limit 1", [homeId, WEEK]);
    await expect(d.tx((t) => removeShift(t, homeId, s.id, NOW))).rejects.toThrow(/already started/);
  });
  it("copies a week without agency bookings, and only into an empty week", async () => {
    const to = addDays(NEXT, 7);
    const r = await d.tx((t) => copyPreviousWeek(t, homeId, to));
    expect(r.copied).toBeGreaterThan(80);
    expect(await d.q("select 1 from shifts where home_id=$1 and shift_date>=$2 and staff_id is null", [homeId, to])).toHaveLength(0);
    await expect(d.tx((t) => copyPreviousWeek(t, homeId, to))).rejects.toThrow(/Clear this week first/);
    await d.tx((t) => clearWeek(t, homeId, to));
  });
  it("suggests only people with no red warning for the gap", async () => {
    const w = await loadWeek(d, homeId, addDays(NEXT, 7)), early = w.templates.find((x) => x.kind === "early")!;
    const c = await findCover(d, homeId, addDays(NEXT, 7), w.units[0].id, early.id, addDays(NEXT, 9));
    expect(c.length).toBeGreaterThan(0);
    const r = await d.tx(async (t) => { const x = await placeShift(t, { homeId, weekStart: addDays(NEXT, 7), unitId: w.units[0].id, templateId: early.id, date: addDays(NEXT, 9), staffId: c[0].id }, NOW); await removeShift(t, homeId, x.shiftId, NOW); return x; });
    expect(r.warnings.filter((f) => f.severity === "red" && f.staffId === c[0].id)).toEqual([]);
  });
});

describe("changes after publishing", () => {
  it("a new problem on a published week can be signed, republished and shown in the pack", async () => {
    const w = await loadWeek(d, homeId, WEEK), future = w.input.shifts.find((s) => s.date > "2026-06-18" && s.staffId && w.staff.find((p) => p.id === s.staffId)?.role === "care_assistant")!;
    await d.q("update staff set check_date=null where id=$1", [future.staffId]);
    const a = assess(await loadWeek(d, homeId, WEEK), NOW), f = a.findings.find((x) => x.rule === "CRIMINAL_CHECK_MISSING")!;
    await expect(d.tx((t) => publishWeek(t, actor, homeId, WEEK, NOW))).rejects.toThrow(/before this rota can be published/);
    for (const b of a.blockers) await d.tx((t) => signOverrides(t, actor, homeId, WEEK, { fingerprints: [b.fingerprint], reasonCode: "OTHER", mitigation: "Supervised until the certificate is found.", mitigationDue: NEXT, signedName: actor.name }, NOW));
    expect((await d.tx((t) => publishWeek(t, actor, homeId, WEEK, NOW))).version).toBe(2);
    await expect(d.tx((t) => publishWeek(t, actor, homeId, WEEK, NOW))).rejects.toThrow(/Nothing has changed/);
    const { content } = await d.tx((t) => generatePack(t, actor, homeId, WEEK, WEEK, NOW));
    expect(content.weeks[0]).toMatchObject({ version: 2, verified: true });
    expect(content.overrides.map((o) => o.finding)).toContain(f.message);
  });
});

describe("overrides", () => {
  it("rejects a warning that isn't there, and one that can't be overridden", async () => {
    const sign = (fp: string) => d.tx((t) => signOverrides(t, actor, homeId, NEXT, { fingerprints: [fp], reasonCode: "OTHER", mitigation: "Long enough note here", mitigationDue: NEXT, signedName: actor.name }, NOW));
    await expect(sign("made-up")).rejects.toThrow(/rota has changed/);
    const hard = assess(await loadWeek(d, homeId, NEXT)).findings.find((f) => !f.overridable);
    if (hard) await expect(sign(hard.fingerprint)).rejects.toThrow(/can't be overridden/);
  });
  it("the database requires a real mitigation note", async () => {
    await expect(d.q(`insert into overrides(home_id,week_start,fingerprint,rule,severity,finding,reason_code,mitigation,mitigation_due,signed_by,signed_name,signed_title) values ($1,$2,'f','R','red','m','OTHER','  ',$2,$1,'Name','T')`, [homeId, NEXT])).rejects.toThrow(/check constraint/);
  });
});

describe("planned vs actual", () => {
  it("12-week variance equals an independent sum of snapshots and sign-offs", async () => {
    const from = addDays(WEEK, -84), v = await variance(d, homeId, from, addDays(WEEK, -7));
    expect(v).toHaveLength(12);
    let planned = 0, worked = 0;
    for (const p of await d.q("select id from latest_publications where home_id=$1 and week_start between $2 and $3", [homeId, from, addDays(WEEK, -7)]))
      for (const s of await d.q("select shift_id,paid_minutes,employment from snap_shifts where publication_id=$1", [p.id])) {
        planned += s.paid_minutes;
        const [so] = await d.q("select outcome,paid_minutes from signoffs where shift_id=$1 order by revision desc limit 1", [s.shift_id]);
        if (so?.outcome === "worked" && s.employment === "permanent") worked += so.paid_minutes;
      }
    expect(v.reduce((n, x) => n + x.planned, 0)).toBe(planned);
    expect(v.reduce((n, x) => n + x.worked, 0)).toBe(worked);
  });
  it("a correction adds a revision, and absence needs a note", async () => {
    const [s] = await d.q("select so.shift_id from latest_signoffs so where so.home_id=$1 and so.shift_date=$2 and outcome='worked' limit 1", [homeId, addDays(WEEK, -2)]);
    await expect(d.tx((t) => signOff(t, actor, homeId, [{ shiftId: s.shift_id, outcome: "sickness" }], NOW))).rejects.toThrow(/short note/);
    await d.tx((t) => signOff(t, actor, homeId, [{ shiftId: s.shift_id, outcome: "sickness", note: "Went home ill", coverType: "agency", coverName: "A N", coverAgency: "Agency", coverMinutes: 200 }], NOW));
    expect((await d.q("select revision,outcome from signoffs where shift_id=$1 order by revision", [s.shift_id])).map((x) => x.outcome)).toEqual(["worked", "sickness"]);
  });
  it("reads a night finish time as the following morning", async () => {
    const [s] = await d.q("select ss.shift_id from latest_publications lp join snap_shifts ss on ss.publication_id=lp.id where lp.home_id=$1 and ss.kind='night' and ss.shift_date=$2 limit 1", [homeId, addDays(WEEK, -3)]);
    await d.tx((t) => signOff(t, actor, homeId, [{ shiftId: s.shift_id, outcome: "worked", start: "21:00", end: "07:45", breakMin: 30 }], NOW));
    expect((await d.q("select paid_minutes from latest_signoffs where shift_id=$1", [s.shift_id]))[0].paid_minutes).toBe(615);
  });
});

describe("clock-in", () => {
  it("ignores double taps, even at the same instant, and links the rostered shift", async () => {
    const [s] = await d.q(`select ss.staff_id,ss.shift_id,ss.start_at from latest_publications lp join snap_shifts ss on ss.publication_id=lp.id where lp.home_id=$1 and ss.shift_date=$2 and ss.kind='late' and ss.staff_id is not null
      and not exists (select 1 from attendance a where a.staff_id=ss.staff_id and a.clock_out is null) limit 1`, [homeId, addDays(WEEK, 3)]);
    const at = new Date(+new Date(s.start_at) - 5 * 60_000), go = (x: Date) => d.tx((t) => clock(t, homeId, s.staff_id, "kiosk", x));
    const both = await Promise.all([go(at), go(at)]);
    expect(both.map((x) => x.action)).toEqual(["in", "in"]);
    expect(both.filter((x) => x.duplicate)).toHaveLength(1);
    const rows = await d.q("select * from attendance where staff_id=$1 and clock_in=$2", [s.staff_id, at]);
    expect(rows).toHaveLength(1);
    expect(rows[0].shift_id).toBe(s.shift_id);
    expect((await go(new Date(+at + 7.6 * 3_600_000))).action).toBe("out");
    expect((await go(new Date(+at + 7.6 * 3_600_000 + 20_000))).duplicate).toBe(true);
  });
});

describe("payroll period", () => {
  it("was closed by the demo, and can't be closed twice or changed afterwards", async () => {
    const [p] = await d.q("select * from pay_periods where home_id=$1", [homeId]);
    expect(p.from_date).toBe("2026-05-01");
    await expect(d.tx((t) => closePeriod(t, actor, homeId, "2026-05-15", "2026-06-05", NOW))).rejects.toThrow(/overlap/);
    const [s] = await d.q("select shift_id from latest_signoffs where home_id=$1 and shift_date='2026-05-20' limit 1", [homeId]);
    await expect(d.tx((t) => signOff(t, actor, homeId, [{ shiftId: s.shift_id, outcome: "worked" }], NOW))).rejects.toThrow(/closed pay period/);
    await expect(d.tx((t) => closePeriod(t, actor, homeId, "2026-06-01", "2026-06-16", NOW))).rejects.toThrow(/signing off/);
    const byStaff = (lines: any[]) => Object.fromEntries(lines.map((l) => [l.staff.id, l.minutes]));
    expect(byStaff((await payrollPreview(d, homeId, "2026-05-01", "2026-05-31")).lines)).toEqual(byStaff(p.lines));
  });
});

describe("audit pack", () => {
  it("builds PDF and CSV for 12 weeks inside 10 seconds, from frozen data only", async () => {
    const t0 = performance.now();
    const { id } = await d.tx((t) => generatePack(t, actor, homeId, addDays(WEEK, -84), addDays(WEEK, -7), NOW));
    const pack = await loadPack(d, homeId, id), pdf = await packPdf(pack), zip = packZip(pack);
    expect(performance.now() - t0).toBeLessThan(10_000);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(zip.length).toBeGreaterThan(1000);
    expect(pack.content.weeks.every((w) => w.verified)).toBe(true);
    expect(JSON.stringify(pack.content)).not.toContain("Changed");
    expect(packCsvs(pack)["1-published-vs-actual.csv"].trim().split("\r\n")).toHaveLength(pack.content.shifts.length + 1);
  });
  it("the summary sends no names, and without a key falls back to figures that all check out", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const { content } = await d.tx((t) => generatePack(t, actor, homeId, addDays(WEEK, -84), addDays(WEEK, -7), NOW));
    const facts = summaryFacts(content), json = JSON.stringify(facts);
    for (const s of content.staff) expect(json).not.toContain(s.name.split(" ")[1]);
    expect(unknownNumbers(templateSummary(facts), facts)).toEqual([]);
    expect(await writeSummary(content)).toMatchObject({ source: "template", model: null });
  });
});
it("dashboard shows the planted problems", async () => {
  const [h] = await d.q("select * from homes where id=$1", [homeId]);
  const x = await dashboard(d, h, NOW);
  expect(x.unsigned).toBeGreaterThan(0);
  expect(x.expiries.some((e) => e.days !== null && e.days < 0)).toBe(true);
  expect(x.weeks).toHaveLength(4);
  expect(DEMO.email).toContain("example");
});
