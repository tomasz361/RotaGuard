import type { ISODate } from "./time.ts";

export type Jurisdiction = "cqc" | "ci";
export type CareType = "residential" | "nursing";
export type ShiftKind = "early" | "late" | "night";
export type Role = "registered_nurse" | "senior_carer" | "care_assistant" | "manager" | "ancillary";
export type Severity = "red" | "amber";
export type Band = "low" | "medium" | "high" | "one_to_one";

export const KINDS: ShiftKind[] = ["early", "late", "night"];
export const BANDS: Band[] = ["low", "medium", "high", "one_to_one"];
export const ROLES: Role[] = ["registered_nurse", "senior_carer", "care_assistant", "manager", "ancillary"];
export const CARE_ROLES: Role[] = ["registered_nurse", "senior_carer", "care_assistant"];

export const ROLE_LABEL: Record<Role, string> = {
  registered_nurse: "Registered nurse", senior_carer: "Senior carer", care_assistant: "Care assistant",
  manager: "Manager", ancillary: "Ancillary",
};
export const ROLE_SHORT: Record<Role, string> = { registered_nurse: "RN", senior_carer: "SC", care_assistant: "CA", manager: "MG", ancillary: "AN" };
export const KIND_LABEL: Record<ShiftKind, string> = { early: "Early", late: "Late", night: "Night" };
export const BAND_LABEL: Record<Band, string> = { low: "Low", medium: "Medium", high: "High", one_to_one: "1-to-1" };
export const JURISDICTION_LABEL: Record<Jurisdiction, string> = { cqc: "CQC (England)", ci: "Care Inspectorate (Scotland)" };

export interface HomeFacts {
  id: string; name: string; careType: CareType; jurisdiction: Jurisdiction;
  recordsFrom: ISODate; maxWeekMinutes: number; checkRenewalMonths: number;
}
export interface UnitFacts { id: string; name: string }
export interface UnitRule { unitId: string; kind: ShiftKind; minStaff: number; minRn: number; minMedSenior: number }
export interface CourseFacts { code: string; name: string; severity: Severity; roles: Role[] }
export interface StaffFacts {
  id: string; name: string; role: Role; employmentType: "permanent" | "bank"; contractedMinutes: number;
  startDate: ISODate; leaveDate: ISODate | null; wtdOptOut: boolean;
  nmcPin: string | null; nmcExpiry: ISODate | null; ssscNumber: string | null; ssscExpiry: ISODate | null;
  checkType: "DBS" | "PVG"; checkDate: ISODate | null;
  /** course code → expiry of the latest completed record */
  training: Record<string, ISODate>;
}
export interface ShiftFacts {
  id: string; unitId: string; kind: ShiftKind; date: ISODate; start: Date; end: Date; paidMinutes: number;
  staffId: string | null;
  agency: { name: string; worker: string; role: Role; pin: string | null; medCompetent: boolean } | null;
}
export interface LeaveFacts { staffId: string; from: ISODate; to: ISODate; kind: string }
export interface Requirement { unitId: string; date: ISODate; kind: ShiftKind; directMinutes: number; indirectMinutes: number }

export type RuleCode =
  | "UNDERSTAFFED" | "CARE_HOURS_SHORT" | "NO_REGISTERED_NURSE" | "NO_MED_COMPETENT_SENIOR"
  | "DOUBLE_BOOKED" | "NOT_EMPLOYED" | "ON_LEAVE" | "REST_UNDER_11H" | "WEEK_OVER_48H" | "WTD_AVERAGE_OVER_48H" | "WEEK_OVER_LIMIT"
  | "NMC_INVALID" | "SSSC_INVALID" | "CRIMINAL_CHECK_MISSING" | "CRIMINAL_CHECK_RENEWAL" | "TRAINING_LAPSED" | "AGENCY_PIN_MISSING";

export interface Finding {
  rule: RuleCode; severity: Severity; overridable: boolean; message: string; reference: string;
  staffId: string | null; unitId: string | null; date: ISODate; kind: ShiftKind | null; shiftIds: string[];
  /** Identifies the exact facts behind the finding. An override applies only while these facts are unchanged. */
  fingerprint: string;
}
export interface Coverage {
  unitId: string; date: ISODate; kind: ShiftKind; required: number; assigned: number;
  requiredMinutes: number; assignedMinutes: number; minRn: number; rn: number; minMedSenior: number; medSenior: number;
}
export interface WeekEvaluation {
  findings: Finding[]; coverage: Coverage[];
  staffWeek: Record<string, { minutes: number; averageMinutes: number; referenceWeeks: number }>;
}

export const RULE_LABEL: Record<RuleCode, string> = {
  UNDERSTAFFED: "Understaffed shift", CARE_HOURS_SHORT: "Care hours below assessed need",
  NO_REGISTERED_NURSE: "No registered nurse", NO_MED_COMPETENT_SENIOR: "No medication-competent senior",
  DOUBLE_BOOKED: "Double booked", NOT_EMPLOYED: "Outside employment dates", ON_LEAVE: "On approved leave",
  REST_UNDER_11H: "Under 11 hours' rest", WEEK_OVER_48H: "Over 48 hours this week",
  WTD_AVERAGE_OVER_48H: "17-week average over 48 hours", WEEK_OVER_LIMIT: "Over the home's weekly limit",
  NMC_INVALID: "NMC registration not valid", SSSC_INVALID: "SSSC registration not valid",
  CRIMINAL_CHECK_MISSING: "No DBS/PVG check", CRIMINAL_CHECK_RENEWAL: "DBS/PVG check due for renewal",
  TRAINING_LAPSED: "Training missing or lapsed", AGENCY_PIN_MISSING: "Agency nurse PIN not recorded",
};

export const REASON_CODES = {
  EMERGENCY_SICKNESS: "Emergency sickness cover", LATE_CANCELLATION: "Late cancellation", AGENCY_UNAVAILABLE: "Agency could not supply",
  RESIDENT_NEED: "Unplanned change in resident need", TRAINING_BOOKED: "Training or renewal already booked",
  RENEWAL_IN_PROGRESS: "Registration renewal confirmed in progress", MANAGER_COVER: "Manager or on-call covering the gap", OTHER: "Other (explain in note)",
} as const;
export type ReasonCode = keyof typeof REASON_CODES;
