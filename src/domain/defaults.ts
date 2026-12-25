import type { Jurisdiction, Role, Severity } from "./types.ts";

export const DEFAULT_TEMPLATES = [
  { name: "Early", kind: "early", start_min: 420, end_min: 870, break_min: 30, is_standard: true },
  { name: "Late", kind: "late", start_min: 840, end_min: 1290, break_min: 30, is_standard: true },
  { name: "Night", kind: "night", start_min: 1275, end_min: 435, break_min: 30, is_standard: true },
];
const CARE: Role[] = ["registered_nurse", "senior_carer", "care_assistant", "manager"];
const ALL: Role[] = [...CARE, "ancillary"];
interface Course { code: string; name: string; validity_months: number; severity: Severity; roles: Role[] }

/**
 * Refresher periods and severities are common starting points that each home can edit. They are not set by statute.
 * Oliver McGowan training is a requirement on CQC-registered providers, so Scottish homes don't get it by default.
 */
export const DEFAULT_COURSES = (j: Jurisdiction): Course[] => [
  { code: "SAFEGUARDING", name: j === "ci" ? "Adult Support and Protection" : "Safeguarding Adults", validity_months: 24, severity: "red", roles: ALL },
  { code: "MOVING_HANDLING", name: "Moving & Handling", validity_months: 12, severity: "red", roles: CARE },
  { code: "MEDICATION", name: "Medication Administration", validity_months: 12, severity: "red", roles: ["registered_nurse", "senior_carer"] },
  { code: "IPC", name: "Infection Prevention & Control", validity_months: 12, severity: "amber", roles: ALL },
  { code: "FIRE", name: "Fire Safety", validity_months: 12, severity: "amber", roles: ALL },
  ...(j === "cqc" ? [
    { code: "OMMT_1", name: "Oliver McGowan Tier 1", validity_months: 36, severity: "amber" as const, roles: ["ancillary"] as Role[] },
    { code: "OMMT_2", name: "Oliver McGowan Tier 2", validity_months: 36, severity: "amber" as const, roles: CARE },
  ] : []),
];
