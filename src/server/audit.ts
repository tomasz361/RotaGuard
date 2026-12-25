import PDFDocument from "pdfkit";
import { strToU8, zipSync } from "fflate";
import { toCsv } from "@/domain/csv";
import { addDays, fmtDate, fmtDay, fmtStamp, fmtTime, hours, type ISODate } from "@/domain/time";
import { JURISDICTION_LABEL, KIND_LABEL, REASON_CODES, ROLE_LABEL, RULE_LABEL, type Jurisdiction, type ReasonCode, type Role, type RuleCode, type ShiftKind } from "@/domain/types";
import type { Tx } from "./db.ts";
import { AppError, notFound } from "./errors.ts";
import { sha256 } from "./crypto.ts";
import { readSnapshot, snapshotDigest, type Actor } from "./rota.ts";
import { variance, type VarianceWeek } from "./evidence.ts";

export interface PackContent {
  home: { name: string; address: string; care_type: string; jurisdiction: Jurisdiction; registration_no: string; bed_count: number };
  from: ISODate; to: ISODate; missingWeeks: ISODate[];
  weeks: { week: ISODate; version: number; publishedAt: string; by: string; sha256: string; verified: boolean; late: boolean }[];
  shifts: { week: ISODate; date: ISODate; unit: string; kind: ShiftKind; template: string; person: string; role: Role; employment: string; planned: string; plannedMinutes: number; outcome: string; actual: string; actualMinutes: number | null; cover: string; signedBy: string; revision: number | null; note: string }[];
  coverage: { week: ISODate; date: ISODate; unit: string; kind: ShiftKind; required: number; assigned: number; minRn: number; rn: number; minMed: number; med: number; requiredMinutes: number; assignedMinutes: number }[];
  staffAsOf: ISODate;
  staff: { name: string; no: string; role: Role; employment: string; nmc: string; nmcExpiry: ISODate | null; sssc: string; ssscExpiry: ISODate | null; check: string; checkDate: ISODate | null; optOut: boolean; average: number; supervisionDue: ISODate | null; appraisalDue: ISODate | null; training: Record<string, ISODate | null> }[];
  courses: { code: string; name: string }[];
  overrides: { id: string; week: ISODate; rule: string; severity: string; finding: string; reasonCode: string; mitigation: string; due: ISODate; by: string; title: string; at: string; closedAt: string | null; closedNote: string | null; closedBy: string | null }[];
  variance: VarianceWeek[];
  /** Missing from packs made before unplanned hours were recorded. */
  unplanned?: { date: ISODate; unit: string; person: string; employment: string; times: string; minutes: number; note: string; by: string }[];
  totals: { shifts: number; signed: number; planned: number; worked: number; bank: number; agency: number; sickness: number; uncovered: number; unitShifts: number; belowRequired: number; withoutNurse: number; withoutMedSenior: number; trainingGaps: number; supervisionOverdue: number; registrationGaps: number };
}

/** Builds a pack from frozen snapshots and signed records only. The live rota, staff and training tables are never read. */
export async function buildPack(t: Tx, homeId: string, from: ISODate, to: ISODate): Promise<PackContent> {
  const pubs = await t.q("select * from latest_publications where home_id=$1 and week_start between $2 and $3 order by week_start", [homeId, from, to]);
  if (!pubs.length) throw new AppError(409, "No rotas have been published in this period, so there is no evidence to include.");
  const c = { from, to, missingWeeks: [], weeks: [], shifts: [], coverage: [], overrides: [], staff: [], courses: [] } as unknown as PackContent;
  for (let w = from; w <= to; w = addDays(w, 7)) if (!pubs.some((p) => p.week_start === w)) c.missingWeeks.push(w);
  const signed = new Map((await t.q("select * from latest_signoffs where home_id=$1 and shift_date between $2 and $3", [homeId, from, addDays(to, 6)])).map((s) => [s.shift_id, s]));
  let lastSnap: Awaited<ReturnType<typeof readSnapshot>> | null = null;
  for (const p of pubs) {
    const snap = await readSnapshot(t, p.id);
    lastSnap = snap;
    const at = new Date(p.published_at);
    c.weeks.push({ week: p.week_start, version: p.version, publishedAt: at.toISOString(), by: p.published_name, sha256: p.sha256, verified: snapshotDigest(p.home, snap) === p.sha256,
      late: p.version === 1 && at.toISOString().slice(0, 10) >= p.week_start });
    for (const s of snap.snap_shifts) {
      const so = signed.get(s.shift_id);
      const span = (a: any, b: any) => `${fmtTime(new Date(a))} to ${fmtTime(new Date(b))}`;
      c.shifts.push({ week: p.week_start, date: s.shift_date, unit: s.unit_name, kind: s.kind, template: s.template_name, person: s.agency_name ? `${s.person_name} (${s.agency_name})` : s.person_name, role: s.person_role, employment: s.employment,
        planned: span(s.start_at, s.end_at), plannedMinutes: s.paid_minutes, outcome: so ? ({ worked: "Worked", sickness: "Sickness", no_show: "Did not attend", cancelled: "Cancelled" } as any)[so.outcome] : "Not signed",
        actual: so?.outcome === "worked" ? span(so.actual_start, so.actual_end) : "", actualMinutes: so ? so.paid_minutes : null,
        cover: so && so.cover_type !== "none" ? `${so.cover_name}${so.cover_agency ? ` (${so.cover_agency})` : " (bank)"}, ${hours(so.cover_minutes)}h` : "", signedBy: so ? `${so.signed_name}, ${fmtStamp(new Date(so.signed_at))}` : "", revision: so?.revision ?? null, note: so?.note ?? "" });
    }
    for (const x of snap.snap_coverage) c.coverage.push({ week: p.week_start, date: x.shift_date, unit: x.unit_name, kind: x.kind, required: x.required, assigned: x.assigned, minRn: x.min_rn, rn: x.rn, minMed: x.min_med_senior, med: x.med_senior, requiredMinutes: x.required_minutes, assignedMinutes: x.assigned_minutes });
  }
  const lastPub = pubs[pubs.length - 1];
  c.home = lastPub.home;
  c.staffAsOf = lastPub.week_start;
  const order: Record<ShiftKind, number> = { early: 0, late: 1, night: 2 };
  const bySlot = (a: any, b: any) => a.date.localeCompare(b.date) || a.unit.localeCompare(b.unit) || order[a.kind as ShiftKind] - order[b.kind as ShiftKind];
  c.shifts.sort((a, b) => bySlot(a, b) || a.person.localeCompare(b.person));
  c.coverage.sort(bySlot);

  const courseNames = new Map<string, string>();
  for (const x of lastSnap!.snap_training) courseNames.set(x.course_code, x.course_name);
  c.courses = [...courseNames].map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name));
  const training = Map.groupBy(lastSnap!.snap_training, (x) => x.staff_id as string);
  c.staff = lastSnap!.snap_credentials.map((s) => ({ name: s.name, no: s.employee_no, role: s.role, employment: s.employment_type, nmc: s.nmc_pin ?? "", nmcExpiry: s.nmc_expiry, sssc: s.sssc_number ?? "", ssscExpiry: s.sssc_expiry,
    check: s.check_type, checkDate: s.check_date, optOut: s.wtd_opt_out, average: s.average_minutes, supervisionDue: s.supervision_due, appraisalDue: s.appraisal_due,
    training: Object.fromEntries((training.get(s.staff_id) ?? []).map((x) => [x.course_code, x.expires_on])) })).sort((a, b) => a.name.localeCompare(b.name));

  // Every override signed for a published week, including any tied to an earlier version of that rota.
  {
    const rows = await t.q("select o.*,x.closed_at,x.note closed_note,x.closed_name from overrides o left join override_closures x on x.override_id=o.id where o.home_id=$1 and o.week_start = any($2::date[]) order by o.signed_at,o.id", [homeId, pubs.map((p) => p.week_start)]);
    c.overrides = rows.map((o) => ({ id: o.id, week: o.week_start, rule: o.rule, severity: o.severity, finding: o.finding, reasonCode: o.reason_code, mitigation: o.mitigation, due: o.mitigation_due, by: o.signed_name, title: o.signed_title,
      at: new Date(o.signed_at).toISOString(), closedAt: o.closed_at ? new Date(o.closed_at).toISOString() : null, closedNote: o.closed_note, closedBy: o.closed_name }));
  }
  c.variance = await variance(t, homeId, from, to);
  c.unplanned = (await t.q("select * from active_unplanned where home_id=$1 and shift_date between $2 and $3 order by start_at,person_name", [homeId, from, addDays(to, 6)])).map((x) => ({ date: x.shift_date, unit: x.unit_name, person: x.person_name, employment: x.employment,
    times: `${fmtTime(new Date(x.start_at))} to ${fmtTime(new Date(x.end_at))}`, minutes: x.paid_minutes, note: x.note, by: `${x.signed_name}, ${fmtStamp(new Date(x.signed_at))}` }));
  const sum = (k: keyof VarianceWeek) => c.variance.reduce((n, v) => n + (v[k] as number), 0);
  const asOf = c.staffAsOf;
  const lapsed = (d: ISODate | null) => !d || d < asOf;
  c.totals = { shifts: sum("shifts"), signed: sum("signed"), planned: sum("planned"), worked: sum("worked"), bank: sum("bank"), agency: sum("agency"), sickness: sum("sickness"), uncovered: sum("uncovered"),
    unitShifts: c.coverage.length, belowRequired: c.coverage.filter((x) => x.assigned < x.required).length, withoutNurse: c.coverage.filter((x) => x.rn < x.minRn).length, withoutMedSenior: c.coverage.filter((x) => x.med < x.minMed).length,
    trainingGaps: c.staff.reduce((n, s) => n + Object.values(s.training).filter(lapsed).length, 0),
    supervisionOverdue: c.staff.reduce((n, s) => n + Number(lapsed(s.supervisionDue)) + Number(lapsed(s.appraisalDue)), 0),
    registrationGaps: c.staff.filter((s) => (s.role === "registered_nurse" ? lapsed(s.nmcExpiry) : c.home.jurisdiction === "ci" && s.role !== "ancillary" && lapsed(s.ssscExpiry))).length };
  return c;
}

export async function generatePack(t: Tx, actor: Pick<Actor, "name">, homeId: string, from: ISODate, to: ISODate, now = new Date()) {
  const started = performance.now();
  const content = await buildPack(t, homeId, from, to);
  const json = JSON.stringify(content);
  const [r] = await t.q("insert into audit_packs(home_id,from_week,to_week,content,sha256,generated_name,generated_at,build_ms) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id",
    [homeId, from, to, json, sha256(json), actor.name, now, Math.round(performance.now() - started)]);
  return { id: r.id as string, content };
}
export interface Pack { id: string; content: PackContent; sha256: string; generated_name: string; generated_at: Date; build_ms: number; from_week: ISODate; to_week: ISODate; summary: { body: string; source: string; model: string | null; note: string; input_tokens: number | null; output_tokens: number | null } | null }
export async function loadPack(t: Tx, homeId: string, id: string): Promise<Pack> {
  const [p] = await t.q("select * from audit_packs where id=$1 and home_id=$2", [id, homeId]);
  if (!p) throw notFound("That audit pack");
  const [s] = await t.q("select * from audit_summaries where pack_id=$1", [id]);
  return { ...p, generated_at: new Date(p.generated_at), summary: s ?? null };
}

const rule = (r: string) => RULE_LABEL[r as RuleCode] ?? r;
const reason = (r: string) => REASON_CODES[r as ReasonCode] ?? r;
export function packCsvs(p: Pack): Record<string, string> {
  const c = p.content;
  return {
    "1-published-vs-actual.csv": toCsv(["Week", "Date", "Unit", "Shift", "Pattern", "Person", "Role", "Employment", "Planned", "Planned hours", "Outcome", "Actual", "Actual hours", "Cover", "Signed by", "Revision", "Note"],
      c.shifts.map((s) => [s.week, s.date, s.unit, KIND_LABEL[s.kind], s.template, s.person, ROLE_LABEL[s.role], s.employment, s.planned, hours(s.plannedMinutes, 2), s.outcome, s.actual, s.actualMinutes === null ? "" : hours(s.actualMinutes, 2), s.cover, s.signedBy, s.revision ?? "", s.note])),
    "2-safe-staffing-checks.csv": toCsv(["Week", "Date", "Unit", "Shift", "Required staff", "Rostered staff", "Required nurses", "Nurses", "Required medication-competent seniors", "Medication-competent seniors", "Required care hours", "Rostered care hours"],
      c.coverage.map((x) => [x.week, x.date, x.unit, KIND_LABEL[x.kind], x.required, x.assigned, x.minRn, x.rn, x.minMed, x.med, hours(x.requiredMinutes, 2), hours(x.assignedMinutes, 2)])),
    "3-credentials-and-training.csv": toCsv(["Employee number", "Name", "Role", "Employment", "NMC PIN", "NMC expiry", "SSSC number", "SSSC expiry", "Check", "Check date", "48-hour opt-out", "Average weekly hours", "Supervision due", "Appraisal due", ...c.courses.map((x) => `${x.name} expiry`)],
      c.staff.map((s) => [s.no, s.name, ROLE_LABEL[s.role], s.employment, s.nmc, s.nmcExpiry, s.sssc, s.ssscExpiry, s.check, s.checkDate, s.optOut ? "Yes" : "No", hours(s.average, 2), s.supervisionDue, s.appraisalDue, ...c.courses.map((x) => x.code in s.training ? s.training[x.code] ?? "Not completed" : "Not required")])),
    "4-signed-overrides.csv": toCsv(["Week", "Rule", "Severity", "Warning", "Reason code", "Mitigation", "Follow-up due", "Signed by", "Job title", "Signed at (UTC)", "Follow-up closed at (UTC)", "Closed by", "Closing note"],
      c.overrides.map((o) => [o.week, rule(o.rule), o.severity, o.finding, reason(o.reasonCode), o.mitigation, o.due, o.by, o.title, o.at, o.closedAt, o.closedBy, o.closedNote])),
    "5-weekly-variance.csv": toCsv(["Week", "Planned hours", "Permanent hours", "Bank hours", "Agency hours", "Sickness hours", "Did not attend hours", "Uncovered hours", "Of which unplanned hours", "Shifts", "Signed off"],
      c.variance.map((v) => [v.week, ...[v.planned, v.worked, v.bank, v.agency, v.sickness, v.noShow, v.uncovered, v.unplanned ?? 0].map((m) => hours(m, 2)), v.shifts, v.signed])),
    "6-publication-record.csv": toCsv(["Week", "Version", "Published at (UTC)", "Published by", "SHA-256", "Snapshot verified"], c.weeks.map((w) => [w.week, w.version, w.publishedAt, w.by, w.sha256, w.verified ? "Yes" : "NO"])),
    "7-unplanned-hours.csv": toCsv(["Date", "Unit", "Person", "Employment", "Worked", "Paid hours", "Reason", "Signed by"], (c.unplanned ?? []).map((x) => [x.date, x.unit, x.person, x.employment, x.times, hours(x.minutes, 2), x.note, x.by])),
  };
}
export const packZip = (p: Pack) => Buffer.from(zipSync(Object.fromEntries(Object.entries(packCsvs(p)).map(([k, v]) => [k, strToU8("\ufeff" + v)]))));

const INK = "#1b1513", MUTED = "#6b5f5a", LINE = "#ddd3ce", DARK = "#2a1c16", BRAND = "#ad380d", RED = "#ab1136", AMBER = "#7d4f00";
type Cell = string | { t: string; c?: string };
export function packPdf(p: Pack): Promise<Buffer> {
  const c = p.content, cqc = c.home.jurisdiction === "cqc";
  const doc = new PDFDocument({ size: "A4", layout: "landscape", margins: { top: 42, bottom: 44, left: 40, right: 40 }, bufferPages: true,
    info: { Title: `Inspection audit pack: ${c.home.name}`, Author: "RotaGuard", CreationDate: p.generated_at } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((res, rej) => { doc.on("data", (b) => chunks.push(b)); doc.on("end", () => res(Buffer.concat(chunks))); doc.on("error", rej); });
  const W = doc.page.width - 80, bottom = () => doc.page.height - 50;
  // The built-in PDF fonts cover Western European text; anything outside that is replaced rather than printed as garbage.
  const clean = (s: string) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, "-").normalize("NFC").replace(/[^\x0a\x20-\x7e\xa0-\xff]/g, (ch) => { const b = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, ""); return /^[\x20-\x7e]+$/.test(b) ? b : "?"; });
  const text = (s: string, o: { size?: number; bold?: boolean; color?: string; gap?: number; width?: number } = {}) => {
    doc.font(o.bold ? "Helvetica-Bold" : "Helvetica").fontSize(o.size ?? 9.5).fillColor(o.color ?? INK).text(clean(s), 40, doc.y, { width: o.width ?? W, lineGap: 1.5 });
    doc.y += o.gap ?? 4;
  };
  const section = (title: string, ref: string, newPage = true) => {
    if (newPage) doc.addPage(); else if (doc.y > bottom() - 110) doc.addPage(); else doc.y += 12;
    text(title, { size: 15, bold: true, color: DARK, gap: 1 });
    text(ref, { size: 8.5, color: BRAND, gap: 8 });
  };
  const table = (heads: string[], widths: number[], rows: Cell[][], empty: string) => {
    if (!rows.length) return text(empty, { color: MUTED });
    const total = widths.reduce((a, b) => a + b, 0), w = widths.map((x) => (x / total) * W), pad = 4, size = 7.5;
    const xs = w.map((_, i) => 40 + w.slice(0, i).reduce((a, b) => a + b, 0));
    const head = () => {
      doc.font("Helvetica-Bold").fontSize(size);
      const h = Math.max(...heads.map((s, i) => doc.heightOfString(s, { width: w[i] - pad * 2 }))) + 8, y = doc.y;
      doc.rect(40, y, W, h).fill(DARK);
      heads.forEach((s, i) => doc.fillColor("#fff").text(s, xs[i] + pad, y + 4, { width: w[i] - pad * 2 }));
      doc.y = y + h;
    };
    head();
    for (const r of rows) {
      doc.font("Helvetica").fontSize(size);
      const cells = r.map((x) => (typeof x === "string" ? { t: x } : x)).map((x) => ({ ...x, t: clean(x.t) })) as { t: string; c?: string }[];
      const h = Math.max(...cells.map((x, i) => doc.heightOfString(x.t || " ", { width: w[i] - pad * 2 }))) + 6;
      if (doc.y + h > bottom()) { doc.addPage(); head(); doc.font("Helvetica").fontSize(size); }
      const y = doc.y;
      cells.forEach((x, i) => { if (x.t) doc.font(x.c ? "Helvetica-Bold" : "Helvetica").fillColor(x.c ?? INK).text(x.t, xs[i] + pad, y + 3, { width: w[i] - pad * 2 }); });
      doc.moveTo(40, y + h).lineTo(40 + W, y + h).lineWidth(0.5).strokeColor(LINE).stroke();
      doc.y = y + h;
    }
    doc.y += 6;
  };
  const exp = (d: ISODate | null | undefined, missing = "None", late = "expired"): Cell => (!d ? { t: missing, c: RED } : d < c.staffAsOf ? { t: `${fmtDate(d)} (${late})`, c: RED } : fmtDate(d));

  // Cover
  doc.rect(0, 0, doc.page.width, 116).fill(DARK);
  doc.y = 34;
  text("Inspection audit pack", { size: 11, color: "#f3cdbd", gap: 2 });
  text(c.home.name, { size: 24, bold: true, color: "#ffffff" });
  doc.y = 134;
  text([c.home.address, `${c.home.care_type === "nursing" ? "Nursing home" : "Residential home"}, ${c.home.bed_count} beds`, `${JURISDICTION_LABEL[c.home.jurisdiction]} registration ${c.home.registration_no || "not recorded"}`].filter(Boolean).join("  |  "), { color: MUTED });
  text(`Weeks beginning ${fmtDate(c.from)} to ${fmtDate(c.to)}. Generated ${fmtStamp(p.generated_at)} by ${p.generated_name}.`, { gap: 10 });
  const t = c.totals;
  const stats: [string, string][] = [["Weeks published", `${c.weeks.length} of ${c.weeks.length + c.missingWeeks.length}`], ["Shifts signed off", `${t.signed} of ${t.shifts}`], ["Unit shifts below required", `${t.belowRequired} of ${t.unitShifts}`], ["Overrides signed", String(c.overrides.length)], ["Agency hours", hours(t.agency)], ["Uncovered hours", hours(t.uncovered)]];
  const sy = doc.y, sw = W / stats.length;
  stats.forEach(([k, v], i) => {
    doc.moveTo(40 + i * sw, sy).lineTo(40 + i * sw, sy + 40).lineWidth(1.5).strokeColor(BRAND).stroke();
    doc.font("Helvetica-Bold").fontSize(15).fillColor(DARK).text(v, 48 + i * sw, sy + 2, { width: sw - 12 });
    doc.font("Helvetica").fontSize(8).fillColor(MUTED).text(k, 48 + i * sw, sy + 24, { width: sw - 12 });
  });
  doc.y = sy + 58;
  if (p.summary) {
    text("Inspection readiness summary", { size: 13, bold: true, color: DARK });
    for (const line of p.summary.body.split("\n").filter((x) => x.trim())) text(line.trim(), { bold: line.trim().length < 40 && !/[.]$/.test(line.trim()), gap: 4 });
    text(p.summary.source === "claude" ? "Wording by Claude, from figures calculated by RotaGuard. All compliance checks are made by fixed rules, not by AI." : "Wording and figures by RotaGuard's fixed rules.", { size: 8, color: MUTED });
  }
  section("Where to find the evidence", cqc ? "Health and Social Care Act 2008 (Regulated Activities) Regulations 2014" : "Quality framework for care homes for adults; Health and Care (Staffing) (Scotland) Act 2019", false);
  table(["Requirement", "Evidence in this pack"], [5, 6], cqc ? [
    ["Regulation 18(1): sufficient numbers of suitably qualified, competent, skilled and experienced staff", "Section 1 Published vs actual rotas; Section 2 Staffing exceptions; Section 5 Weekly variance"],
    ["Regulation 18(2)(a): support, training, professional development, supervision and appraisal", "Section 3 Credentials, supervision and training matrix"],
    ["Regulation 18(2)(c): professional registration", "Section 3, NMC PIN and expiry columns"], ["Regulation 17: records and governance", "Section 4 Signed overrides; Section 6 Publication record"]] : [
    ["Quality Indicator 3.3: staffing arrangements are right and staff work well together", "Section 1 Published vs actual rotas; Section 2 Staffing exceptions; Section 5 Weekly variance"],
    ["2019 Act, section 7: appropriate staffing", "Section 2 Staffing exceptions; Section 4 Signed overrides"], ["2019 Act, section 8: training of staff", "Section 3 Credentials, supervision and training matrix"], ["SSSC and NMC registration", "Section 3, registration columns"]], "");

  section("1. Published vs actual rotas", "Planned shifts as frozen at publication, with signed actual hours");
  table(["Date", "Unit", "Shift", "Person", "Role", "Planned", "Outcome", "Actual", "Hours", "Cover and notes", "Signed off by"], [8, 9, 5, 14, 10, 9, 8, 9, 5, 17, 17],
    c.shifts.map((s) => [fmtDay(s.date), s.unit, KIND_LABEL[s.kind], s.person, ROLE_LABEL[s.role], s.planned, s.outcome === "Worked" ? s.outcome : { t: s.outcome, c: s.outcome === "Not signed" ? MUTED : AMBER }, s.actual, s.actualMinutes === null ? "" : hours(s.actualMinutes), [s.cover, s.note].filter(Boolean).join(". "), s.signedBy]), "No shifts.");
  if (c.unplanned?.length) {
    if (doc.y > bottom() - 90) doc.addPage(); else doc.y += 8;
    text("Hours worked outside the published rota", { size: 11, bold: true, color: DARK });
    table(["Date", "Unit", "Person", "Worked", "Hours", "Reason", "Signed off by"], [8, 10, 14, 10, 5, 24, 18], c.unplanned.map((x) => [fmtDay(x.date), x.unit, x.person, x.times, hours(x.minutes), x.note, x.by]), "");
  }
  section("2. Staffing exceptions", "Every published unit shift that fell below a staffing requirement");
  const gaps = c.coverage.filter((x) => x.assigned < x.required || x.rn < x.minRn || x.med < x.minMed);
  text(`${c.coverage.length} unit shifts were checked. ${gaps.length ? `${gaps.length} fell below at least one requirement and could only be published with a signed override.` : "None fell below a requirement."} The full list of checks is in 2-safe-staffing-checks.csv.`);
  table(["Date", "Unit", "Shift", "Staff (rostered / required)", "Registered nurses", "Medication-competent seniors", "Care hours (rostered / required)"], [3, 4, 2, 4, 3, 4, 4],
    gaps.map((x) => [fmtDay(x.date), x.unit, KIND_LABEL[x.kind], { t: `${x.assigned} / ${x.required}`, c: x.assigned < x.required ? RED : undefined }, { t: `${x.rn} / ${x.minRn}`, c: x.rn < x.minRn ? RED : undefined }, { t: `${x.med} / ${x.minMed}`, c: x.med < x.minMed ? RED : undefined }, `${hours(x.assignedMinutes)} / ${hours(x.requiredMinutes)}`]), "");
  section("3. Credentials, supervision and training", `As frozen for the week beginning ${fmtDate(c.staffAsOf)}`);
  table(["Name", "Role", "NMC PIN", "NMC expiry", "SSSC no.", "SSSC expiry", "Check", "Opt-out", "Avg hours", "Supervision due", "Appraisal due"], [13, 11, 8, 10, 8, 10, 12, 6, 6, 10, 10],
    c.staff.map((s) => [s.name, ROLE_LABEL[s.role], s.nmc, s.role === "registered_nurse" ? exp(s.nmcExpiry) : "", s.sssc, !cqc && s.role !== "registered_nurse" && s.role !== "ancillary" ? exp(s.ssscExpiry) : "", s.checkDate ? `${s.check} ${fmtDate(s.checkDate)}` : { t: `${s.check} missing`, c: RED }, s.optOut ? "Yes" : "No", hours(s.average), exp(s.supervisionDue, "None", "overdue"), exp(s.appraisalDue, "None", "overdue")]), "No staff.");
  text("Training matrix: expiry dates", { size: 11, bold: true, color: DARK });
  table(["Name", ...c.courses.map((x) => x.name)], [14, ...c.courses.map(() => 10)], c.staff.map((s) => [s.name, ...c.courses.map((x): Cell => (x.code in s.training ? exp(s.training[x.code], "Missing") : { t: "n/a", c: undefined }))]), "No training records.");
  section("4. Signed overrides", "Each override applied only to the exact warning shown. Entries cannot be edited or deleted.");
  table(["Week", "Warning", "Level", "Reason", "Mitigation or compensatory rest", "Follow-up due", "Signed by", "Follow-up"], [7, 20, 5, 12, 22, 8, 15, 15],
    c.overrides.map((o) => [fmtDate(o.week), o.finding, { t: o.severity === "red" ? "Red" : "Amber", c: o.severity === "red" ? RED : AMBER }, reason(o.reasonCode), o.mitigation, fmtDate(o.due), `${o.by}, ${o.title}, ${fmtStamp(new Date(o.at))}`, o.closedAt ? `Closed ${fmtStamp(new Date(o.closedAt))} by ${o.closedBy}: ${o.closedNote}` : { t: "Open", c: AMBER }]), "No overrides were signed in this period.");
  section("5. Weekly variance", "Hours planned against hours signed off");
  table(["Week beginning", "Planned", "Permanent", "Bank", "Agency", "Sickness", "Did not attend", "Uncovered", "Signed off"], [3, 2, 2, 2, 2, 2, 2, 2, 2],
    c.variance.map((v) => [fmtDate(v.week), ...[v.planned, v.worked, v.bank, v.agency, v.sickness, v.noShow].map((m) => hours(m)), v.uncovered ? { t: hours(v.uncovered), c: AMBER } : "0", `${v.signed} of ${v.shifts}`]), "");
  section("6. Publication record", "Each hash is recalculated from the stored snapshot when the pack is built", false);
  if (c.missingWeeks.length) text(`No rota was published in RotaGuard for: ${c.missingWeeks.map(fmtDate).join(", ")}.`, { color: AMBER, bold: true });
  table(["Week beginning", "Version", "Published", "By", "SHA-256 of snapshot", "Check"], [4, 2, 6, 5, 16, 4],
    c.weeks.map((w) => [fmtDate(w.week), String(w.version), `${fmtStamp(new Date(w.publishedAt))}${w.late ? " (after the week began)" : ""}`, w.by, w.sha256, w.verified ? "Verified" : { t: "DOES NOT MATCH", c: RED }]), "");

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0;
    doc.font("Helvetica").fontSize(7.5).fillColor(MUTED).text(`${clean(c.home.name)}. Pack ${p.id.slice(0, 8)}, SHA-256 ${p.sha256.slice(0, 16)}...`, 40, doc.page.height - 28, { lineBreak: false });
    doc.text(`Page ${i + 1} of ${range.count}`, 40, doc.page.height - 28, { width: W, align: "right", lineBreak: false });
  }
  doc.end();
  return done;
}
