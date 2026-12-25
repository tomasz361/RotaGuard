import { addDays, daysBetween, mondayOf, ukInstant, weekday, type ISODate } from "./time.ts";
import { toCsv } from "./csv.ts";

export interface SignedShift { staffId: string; date: ISODate; start: Date; end: Date; paidMinutes: number; outcome: "worked" | "sickness" }
export interface PayStaff { id: string; employeeNo: string; firstName: string; lastName: string; contractedMinutes: number; employmentType: "permanent" | "bank"; ratePence: number | null }
export interface PayLeave { staffId: string; from: ISODate; to: ISODate; minutes: number }
export const PAY_TYPES = ["regular", "overtime", "night", "weekend", "leave"] as const;
export type PayType = (typeof PAY_TYPES)[number];
export const PAY_LABEL: Record<PayType, string> = { regular: "Regular hours", overtime: "Overtime", night: "Night enhancement", weekend: "Weekend enhancement", leave: "Approved leave" };
export interface PayrollConfig {
  nightStart: number; nightEnd: number; overtimeMultiplier: number; nightPence: number; weekendPence: number;
  /** Pay element references exactly as they are set up in the customer's payroll software. */
  sage: Record<PayType, string>; xero: Record<PayType, string>;
}
export const DEFAULT_PAYROLL: PayrollConfig = {
  nightStart: 22 * 60, nightEnd: 6 * 60, overtimeMultiplier: 1.25, nightPence: 100, weekendPence: 75,
  sage: { regular: "1", overtime: "2", night: "3", weekend: "4", leave: "5" },
  xero: { regular: "Regular Hours", overtime: "Overtime Hours", night: "Night Enhancement", weekend: "Weekend Enhancement", leave: "Holiday Pay" },
};
export interface PayLine { staff: PayStaff; minutes: Record<PayType, number>; sicknessMinutes: number; daily: { date: ISODate; type: PayType; minutes: number }[] }

const overlap = (a: Date, b: Date, c: Date, d: Date) => Math.max(0, Math.min(+b, +d) - Math.max(+a, +c)) / 60_000;

/** Paid minutes of a shift that fall in the night window and at the weekend. Unpaid break is spread evenly across the shift. */
export function enhancements(s: Pick<SignedShift, "date" | "start" | "end" | "paidMinutes">, cfg: Pick<PayrollConfig, "nightStart" | "nightEnd">) {
  const elapsed = (+s.end - +s.start) / 60_000;
  if (elapsed <= 0) return { night: 0, weekend: 0 };
  let night = 0, weekend = 0;
  for (let i = -1; i <= 1; i++) {
    const d = addDays(s.date, i);
    const end = cfg.nightEnd <= cfg.nightStart ? cfg.nightEnd + 1440 : cfg.nightEnd;
    night += overlap(s.start, s.end, ukInstant(d, cfg.nightStart), ukInstant(d, end));
    if (weekday(d) >= 5) weekend += overlap(s.start, s.end, ukInstant(d, 0), ukInstant(d, 1440));
  }
  const paid = s.paidMinutes / elapsed;
  return { night: Math.round(night * paid), weekend: Math.round(weekend * paid) };
}

/**
 * `shifts` must reach back to the Monday on or before `from`, so that overtime in a week which straddles
 * two pay periods is measured against the whole week. Only shifts dated inside the period are paid.
 */
export function buildPayroll(from: ISODate, to: ISODate, staff: PayStaff[], shifts: SignedShift[], leave: PayLeave[], cfg: PayrollConfig): PayLine[] {
  const byStaff = Map.groupBy(shifts, (s) => s.staffId);
  return staff.map((p) => {
    const line: PayLine = { staff: p, minutes: { regular: 0, overtime: 0, night: 0, weekend: 0, leave: 0 }, sicknessMinutes: 0, daily: [] };
    const put = (date: ISODate, type: PayType, minutes: number) => {
      if (minutes <= 0) return;
      line.minutes[type] += minutes;
      const same = line.daily.find((d) => d.date === date && d.type === type);
      if (same) same.minutes += minutes; else line.daily.push({ date, type, minutes });
    };
    const weekTotal = new Map<ISODate, number>();
    for (const s of (byStaff.get(p.id) ?? []).sort((a, b) => +a.start - +b.start)) {
      const paidHere = s.date >= from && s.date <= to;
      if (s.outcome === "sickness") { if (paidHere) line.sicknessMinutes += s.paidMinutes; continue; }
      const wk = mondayOf(s.date), before = weekTotal.get(wk) ?? 0;
      weekTotal.set(wk, before + s.paidMinutes);
      if (!paidHere) continue;
      // Bank staff have no contracted hours, so everything they work is regular time.
      const room = p.employmentType === "bank" ? Infinity : Math.max(0, p.contractedMinutes - before);
      const regular = Math.min(s.paidMinutes, room);
      put(s.date, "regular", regular);
      put(s.date, "overtime", s.paidMinutes - regular);
      const e = enhancements(s, cfg);
      put(s.date, "night", e.night);
      put(s.date, "weekend", e.weekend);
    }
    for (const l of leave) if (l.staffId === p.id) {
      const total = daysBetween(l.from, l.to) + 1;
      // Cumulative rounding keeps the daily figures adding up to the exact leave total, even across two periods.
      for (let i = 0; i < total; i++) {
        const d = addDays(l.from, i);
        const m = Math.round((l.minutes * (i + 1)) / total) - Math.round((l.minutes * i) / total);
        if (d >= from && d <= to) put(d, "leave", m);
      }
    }
    line.daily.sort((a, b) => a.date.localeCompare(b.date) || PAY_TYPES.indexOf(a.type) - PAY_TYPES.indexOf(b.type));
    return line;
  }).filter((l) => l.daily.length || l.sicknessMinutes);
}

const h = (min: number) => Number((min / 60).toFixed(2));
export function rateFor(type: PayType, p: PayStaff, cfg: PayrollConfig): string {
  if (type === "night") return (cfg.nightPence / 100).toFixed(2);
  if (type === "weekend") return (cfg.weekendPence / 100).toFixed(2);
  if (p.ratePence === null) return "";
  return ((p.ratePence * (type === "overtime" ? cfg.overtimeMultiplier : 1)) / 100).toFixed(2);
}

/** Sage 50 Payroll UK, "Employee Payments (Hours and Rates)" import: one row per employee and pay element. */
export const sageCsv = (lines: PayLine[], cfg: PayrollConfig) => toCsv(["Employee Reference", "Payment Reference", "Hours", "Rate"],
  lines.flatMap((l) => PAY_TYPES.filter((t) => l.minutes[t] > 0).map((t) => [l.staff.employeeNo, cfg.sage[t], h(l.minutes[t]), rateFor(t, l.staff, cfg)])));

/** BrightPay hourly payments import: one row per employee, one payment block per pay type. */
export const brightPayCsv = (lines: PayLine[], cfg: PayrollConfig) => toCsv(
  ["Employee works number", "Employee first name", "Employee surname",
    ...PAY_TYPES.flatMap((_, i) => [`Payment ${i + 1} Rate per hour (if different from standard rate)`, `Payment ${i + 1} Description`, `Payment ${i + 1} Number of normal hours`])],
  lines.map((l) => [l.staff.employeeNo, l.staff.firstName, l.staff.lastName,
    ...PAY_TYPES.flatMap((t) => l.minutes[t] > 0 ? [rateFor(t, l.staff, cfg), PAY_LABEL[t], h(l.minutes[t])] : ["", "", ""])]));

/** Xero Payroll UK timesheet lines: one row per employee, day and earnings rate. */
export const xeroCsv = (lines: PayLine[], cfg: PayrollConfig) => toCsv(["Employee Number", "First Name", "Last Name", "Date", "Earnings Rate", "Hours"],
  lines.flatMap((l) => l.daily.map((d) => [l.staff.employeeNo, l.staff.firstName, l.staff.lastName, d.date.split("-").reverse().join("/"), cfg.xero[d.type], h(d.minutes)])));
