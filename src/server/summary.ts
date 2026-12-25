import Anthropic from "@anthropic-ai/sdk";
import { REASON_CODES, RULE_LABEL, type ReasonCode, type RuleCode } from "@/domain/types";
import { hours } from "@/domain/time";
import type { PackContent } from "./audit.ts";
import { configured } from "./integrations.ts";

export const summaryModel = () => process.env.ANTHROPIC_MODEL || "claude-opus-5-6";

/**
 * What Claude is given: totals that the backend has already worked out. No staff or resident names,
 * no PINs and no free-text notes leave the system.
 */
export function summaryFacts(c: PackContent) {
  const t = c.totals;
  const count = (xs: string[]) => Object.entries(xs.reduce<Record<string, number>>((m, x) => ({ ...m, [x]: (m[x] ?? 0) + 1 }), {})).map(([what, n]) => ({ what, count: n }));
  return {
    regulator: c.home.jurisdiction === "cqc" ? "CQC Regulation 18" : "Care Inspectorate Quality Indicator 3.3",
    service: c.home.care_type, weeks_covered: c.weeks.length,
    shifts_planned: t.shifts, shifts_signed_off: t.signed, planned_hours: hours(t.planned), own_staff_hours: hours(t.worked), bank_hours: hours(t.bank), agency_hours: hours(t.agency),
    sickness_hours: hours(t.sickness), uncovered_hours: hours(t.uncovered),
    unit_shifts_checked: t.unitShifts, unit_shifts_below_required_staffing: t.belowRequired, unit_shifts_without_required_nurse: t.withoutNurse, unit_shifts_without_medication_competent_senior: t.withoutMedSenior,
    overrides_signed: c.overrides.length, overrides_with_follow_up_still_open: c.overrides.filter((o) => !o.closedAt).length,
    overrides_by_rule: count(c.overrides.map((o) => RULE_LABEL[o.rule as RuleCode] ?? o.rule)), overrides_by_reason: count(c.overrides.map((o) => REASON_CODES[o.reasonCode as ReasonCode] ?? o.reasonCode)),
    training_records_missing_or_lapsed: t.trainingGaps, supervisions_overdue: t.supervisionOverdue, registrations_not_valid: t.registrationGaps,
    recent_weeks: c.variance.slice(-6).map((v, i) => ({ week: `recent week ${i + 1}`, agency_hours: hours(v.agency), sickness_hours: hours(v.sickness) })),
  };
}
type Facts = ReturnType<typeof summaryFacts>;

const SYSTEM = `You write the plain-English summary page of a UK care home's staffing evidence pack. The readers are the registered manager and an inspector.
The figures were calculated and signed off elsewhere. Quote them exactly as given. Do not calculate, add up, average, compare as a percentage, or estimate any new number, and write every number as digits.
Do not say whether the home is compliant or predict a rating: that is the inspector's judgement.
Write three short paragraphs, 170 words in total at most, with these headings each on their own line: "Staffing picture", "Overrides explained", "Suggested actions". No bullet points, no markdown, no dashes used as punctuation.`;

/** Rejects a summary that contains any figure the backend did not supply. */
export function unknownNumbers(text: string, facts: unknown): string[] {
  const nums = (s: string) => (s.replace(/(\d),(?=\d{3})/g, "$1").match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  const known = new Set([...nums(JSON.stringify(facts)), 11, 17, 48, 18]);
  return nums(text).filter((n) => !known.has(n)).map(String);
}

export function templateSummary(f: Facts): string {
  const n = (x: number, one: string, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;
  const acts: string[] = [];
  if (f.overrides_with_follow_up_still_open) acts.push(`close the follow-up on ${n(f.overrides_with_follow_up_still_open, "override")}`);
  if (f.training_records_missing_or_lapsed) acts.push(`book ${n(f.training_records_missing_or_lapsed, "missing or lapsed training record")}`);
  if (f.supervisions_overdue) acts.push(`hold ${n(f.supervisions_overdue, "overdue supervision or appraisal", "overdue supervisions and appraisals")}`);
  if (f.registrations_not_valid) acts.push(`resolve ${n(f.registrations_not_valid, "registration that is not valid", "registrations that are not valid")}`);
  if (f.shifts_signed_off < f.shifts_planned) acts.push("sign off the remaining shifts");
  const list = (xs: { what: string; count: number }[]) => xs.map((x) => `${x.what.toLowerCase()} (${x.count})`).join(", ");
  return [
    "Staffing picture",
    `This pack covers ${n(f.weeks_covered, "published week")}. ${f.shifts_signed_off} of ${f.shifts_planned} shifts have signed actual hours. Permanent staff worked ${f.own_staff_hours} hours, bank staff ${f.bank_hours} and agency staff ${f.agency_hours}. Sickness accounted for ${f.sickness_hours} planned hours, and ${f.uncovered_hours} hours were not covered. Of ${f.unit_shifts_checked} unit shifts, ${f.unit_shifts_below_required_staffing} were published below the required staffing level.`,
    "Overrides explained",
    f.overrides_signed ? `Managers signed ${n(f.overrides_signed, "override")}. The warnings were: ${list(f.overrides_by_rule)}. The reasons given were: ${list(f.overrides_by_reason)}.` : "No overrides were signed in this period.",
    "Suggested actions",
    acts.length ? `${acts.join("; ").replace(/^./, (c) => c.toUpperCase())}.` : "No outstanding actions were found in the records covered by this pack.",
  ].join("\n");
}

export async function writeSummary(c: PackContent): Promise<{ body: string; source: "claude" | "template"; model: string | null; input: number | null; output: number | null; note: string }> {
  const facts = summaryFacts(c);
  const fallback = (note: string, input: number | null = null, output: number | null = null) => ({ body: templateSummary(facts), source: "template" as const, model: null, input, output, note });
  if (!configured.claude()) return fallback("Claude isn't connected, so this is RotaGuard's standard summary.");
  try {
    const r = await new Anthropic({ timeout: 25_000, maxRetries: 1 }).beta.messages.create({
      model: summaryModel(), max_tokens: 3000, output_config: { effort: "low" },
      // If a safety check declines the request, the API retries it once on a suitable model.
      betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
      system: SYSTEM, messages: [{ role: "user", content: JSON.stringify(facts) }],
    });
    const { input_tokens: i, output_tokens: o } = r.usage;
    if (r.stop_reason !== "end_turn") return fallback("Claude didn't finish the summary, so this is RotaGuard's standard summary.", i, o);
    const text = r.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim();
    if (!text) return fallback("Claude returned no text, so this is RotaGuard's standard summary.", i, o);
    const bad = unknownNumbers(text, facts);
    if (bad.length) return fallback("Claude's draft contained a figure that isn't in the records, so it was discarded and replaced by RotaGuard's standard summary.", i, o);
    return { body: text, source: "claude", model: r.model, input: i, output: o, note: "" };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) console.error("Claude API key was rejected");
    else if (e instanceof Anthropic.RateLimitError) console.error("Claude API rate limit reached");
    else if (e instanceof Anthropic.APIError) console.error("Claude API error", e.status, e.message);
    else throw e;
    return fallback("Claude couldn't be reached, so this is RotaGuard's standard summary.");
  }
}
