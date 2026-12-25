import { describe, expect, it } from "vitest";
import { brightPayCsv, buildPayroll, DEFAULT_PAYROLL as cfg, enhancements, sageCsv, xeroCsv, type PayStaff, type SignedShift } from "@/domain/payroll";
import { shiftInstants } from "@/domain/time";
import { csvCell } from "@/domain/csv";
import { unknownNumbers } from "@/server/summary";

const p = (o: Partial<PayStaff> = {}): PayStaff => ({ id: "a", employeeNo: "1001", firstName: "Ann", lastName: "O'Neil, Jr", contractedMinutes: 840, employmentType: "permanent", ratePence: 1200, ...o });
const s = (date: string, a = 420, b = 870, o: Partial<SignedShift> = {}): SignedShift => ({ staffId: "a", date, ...shiftInstants(date, a, b), paidMinutes: 420, outcome: "worked", ...o });

describe("payroll", () => {
  it("splits regular and overtime against weekly contracted hours", () => {
    const [l] = buildPayroll("2026-06-01", "2026-06-07", [p()], [s("2026-06-01"), s("2026-06-02"), s("2026-06-03")], [], cfg);
    expect(l.minutes).toMatchObject({ regular: 840, overtime: 420, weekend: 0, night: 0 });
  });
  it("counts earlier days of a week that straddles two periods, without paying them twice", () => {
    const shifts = [s("2026-06-29"), s("2026-06-30"), s("2026-07-01")];
    expect(buildPayroll("2026-07-01", "2026-07-31", [p()], shifts, [], cfg)[0].minutes).toMatchObject({ regular: 0, overtime: 420 });
    expect(buildPayroll("2026-06-01", "2026-06-30", [p()], shifts, [], cfg)[0].minutes).toMatchObject({ regular: 840, overtime: 0 });
  });
  it("bank staff have no overtime threshold", () => expect(buildPayroll("2026-06-01", "2026-06-07", [p({ employmentType: "bank", contractedMinutes: 0 })], [s("2026-06-01")], [], cfg)[0].minutes).toMatchObject({ regular: 420, overtime: 0 }));
  it("finds night and weekend minutes across midnight", () => {
    // Friday 21:15 to Saturday 07:15: 8 of 10 elapsed hours fall in 22:00 to 06:00, 7.25 on Saturday, 570 of 600 minutes are paid.
    expect(enhancements({ ...s("2026-06-05", 1275, 435), paidMinutes: 570 }, cfg)).toEqual({ night: 456, weekend: 413 });
  });
  it("shares leave across two periods without losing a minute", () => {
    const leave = [{ staffId: "a", from: "2026-06-29", to: "2026-07-05", minutes: 1000 }];
    const a = buildPayroll("2026-06-01", "2026-06-30", [p()], [], leave, cfg)[0].minutes.leave, b = buildPayroll("2026-07-01", "2026-07-31", [p()], [], leave, cfg)[0].minutes.leave;
    expect(a + b).toBe(1000);
  });
  it("sickness is reported but not paid as worked time", () => expect(buildPayroll("2026-06-01", "2026-06-07", [p()], [s("2026-06-01", 420, 870, { outcome: "sickness" })], [], cfg)[0]).toMatchObject({ sicknessMinutes: 420, minutes: { regular: 0 } }));
});
describe("exports", () => {
  const lines = buildPayroll("2026-06-01", "2026-06-07", [p()], [s("2026-06-05"), s("2026-06-06"), s("2026-06-07")], [], cfg);
  it("Sage 50", () => expect(sageCsv(lines, cfg)).toBe("Employee Reference,Payment Reference,Hours,Rate\r\n1001,1,14,12.00\r\n1001,2,7,15.00\r\n1001,4,14,0.75\r\n"));
  it("BrightPay has one row per person with matching column counts", () => {
    const [h, r, end] = brightPayCsv(lines, cfg).split("\r\n");
    expect(h.split(",")).toHaveLength(18);
    expect(r).toBe(`1001,Ann,"O'Neil, Jr",12.00,Regular hours,14,15.00,Overtime,7,,,,0.75,Weekend enhancement,14,,,`);
    expect(end).toBe("");
  });
  it("Xero lines are daily with UK dates", () => expect(xeroCsv(lines, cfg).split("\r\n")[1]).toBe(`1001,Ann,"O'Neil, Jr",05/06/2026,Regular Hours,7`));
  it("neutralises spreadsheet formulas in text but keeps numbers", () => { expect(csvCell("=1+1")).toBe("'=1+1"); expect(csvCell(-5)).toBe("-5"); });
});
describe("AI summary guard", () => {
  it("accepts supplied figures and rejects invented ones", () => {
    expect(unknownNumbers("The home worked 1,250.5 hours against the 48 hour limit.", { h: "1250.5" })).toEqual([]);
    expect(unknownNumbers("Agency use rose 12%.", { h: 5 })).toEqual(["12"]);
  });
});
