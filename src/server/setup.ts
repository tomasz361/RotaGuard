import { STARTER_RATES } from "@/domain/acuity";
import { DEFAULT_COURSES, DEFAULT_TEMPLATES } from "@/domain/defaults";
import { DEFAULT_PAYROLL } from "@/domain/payroll";
import { KINDS } from "@/domain/types";
import { insertMany, type Tx } from "./db.ts";

export async function createHome(t: Tx, orgId: string, by: string, i: { name: string; address: string; careType: string; jurisdiction: string; registrationNo: string; bedCount: number }, recordsFrom: string) {
  const [h] = await t.q(`insert into homes(org_id,name,address,care_type,jurisdiction,registration_no,bed_count,records_from,payroll_config) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
    [orgId, i.name, i.address, i.careType, i.jurisdiction, i.registrationNo, i.bedCount, recordsFrom, JSON.stringify(DEFAULT_PAYROLL)]);
  const homeId = h.id as string;
  await insertMany(t, "shift_templates", DEFAULT_TEMPLATES.map((x) => ({ home_id: homeId, ...x })));
  await insertMany(t, "courses", DEFAULT_COURSES(i.jurisdiction as "cqc" | "ci").map((c, n) => ({ home_id: homeId, ...c, sort: n })));
  await t.q("insert into acuity_rates(home_id,effective_from,rates,recorded_by) values ($1,$2,$3,$4)", [homeId, recordsFrom, JSON.stringify(STARTER_RATES), by]);
  await saveUnit(t, homeId, { name: "Main unit", beds: i.bedCount }, i.careType === "nursing");
  return homeId;
}
export async function saveUnit(t: Tx, homeId: string, u: { name: string; beds: number }, nursing: boolean) {
  const [r] = await t.q("insert into units(home_id,name,beds,sort) values ($1,$2,$3,(select count(*) from units where home_id=$1)) returning id", [homeId, u.name, u.beds]);
  await insertMany(t, "staffing_rules", KINDS.map((k) => ({ unit_id: r.id, kind: k, min_staff: 2, min_rn: nursing ? 1 : 0, min_med_senior: 1 })));
  return r.id as string;
}
