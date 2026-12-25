/** Calendar dates are plain "YYYY-MM-DD" strings; clock times are minutes after local midnight in the UK. */
export type ISODate = string;
export const DAY = 1440;
const MS_MIN = 60_000;

const utc = (d: ISODate) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d: ISODate, n: number): ISODate => new Date(utc(d) + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (a: ISODate, b: ISODate) => Math.round((utc(b) - utc(a)) / 86_400_000);
/** 0 = Monday … 6 = Sunday */
export const weekday = (d: ISODate) => (new Date(utc(d)).getUTCDay() + 6) % 7;
export const mondayOf = (d: ISODate) => addDays(d, -weekday(d));
export const weekDates = (monday: ISODate) => Array.from({ length: 7 }, (_, i) => addDays(monday, i));
export function addMonths(d: ISODate, months: number): ISODate {
  const [y, m, day] = d.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(day, last))).toISOString().slice(0, 10);
}
export const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(utc(s)) && addDays(s, 0) === s;

/** British Summer Time runs from 01:00 UTC on the last Sunday of March to 01:00 UTC on the last Sunday of October. */
function isBst(ms: number) {
  const y = new Date(ms).getUTCFullYear();
  const lastSunday = (month: number) => {
    const end = new Date(Date.UTC(y, month + 1, 0));
    return Date.UTC(y, month, end.getUTCDate() - end.getUTCDay(), 1);
  };
  return ms >= lastSunday(2) && ms < lastSunday(9);
}

/** Instant of a UK wall-clock time. `minutes` may exceed 1440 for a shift that ends the next day. */
export function ukInstant(date: ISODate, minutes: number): Date {
  const asUtc = utc(date) + minutes * MS_MIN;
  const asBst = asUtc - 60 * MS_MIN;
  return new Date(isBst(asBst) ? asBst : asUtc);
}

export function ukLocal(at: Date): { date: ISODate; minutes: number } {
  const shifted = new Date(at.getTime() + (isBst(at.getTime()) ? 60 * MS_MIN : 0));
  return { date: shifted.toISOString().slice(0, 10), minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes() };
}
export const ukToday = (now = new Date()) => ukLocal(now).date;

/** Start and end instants of a shift; an end at or before the start means it finishes the next day. */
export function shiftInstants(date: ISODate, startMin: number, endMin: number) {
  return { start: ukInstant(date, startMin), end: ukInstant(date, endMin <= startMin ? endMin + DAY : endMin) };
}
export const minutesBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / MS_MIN);

export const hhmm = (min: number) => `${String(Math.floor((min % DAY) / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
export const parseHhmm = (s: string) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
export const hours = (min: number, dp = 1) => (min / 60).toFixed(dp).replace(/\.0+$/, "");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const fmtDate = (d: ISODate | null | undefined) => {
  if (!d) return "Not recorded";
  const [y, m, day] = d.split("-").map(Number);
  return `${day} ${MONTHS[m - 1]} ${y}`;
};
export const fmtDay = (d: ISODate) => { const [, m, day] = d.split("-").map(Number); return `${DAYS[weekday(d)]} ${day} ${MONTHS[m - 1]}`; };
export const fmtTime = (at: Date) => hhmm(ukLocal(at).minutes);
export const fmtStamp = (at: Date) => `${fmtDate(ukLocal(at).date)}, ${fmtTime(at)}`;
