import { addDays, addMonths, mondayOf, shiftInstants, ukToday, weekDates, type ISODate } from "@/domain/time";
import { needsSssc } from "@/domain/engine";
import { KINDS, type Role, type ShiftKind } from "@/domain/types";
import { insertMany, type Db, type Tx } from "./db.ts";
import { hashSecret } from "./crypto.ts";
import { createHome } from "./setup.ts";
import { lockWeek, publishWeek, signOverrides, type Actor } from "./rota.ts";
import { closePeriod, signOff, type SignOff } from "./evidence.ts";
import { assess, loadWeek } from "./week.ts";

/** Fictional homes and people, for demonstrations and tests. */
export const DEMO = { email: "demo@rotaguard.example", password: "SafeStaffing-Demo", pin: "4826", name: "Priya Nair" };

function random(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}
const FIRST = "Amara,Bethan,Callum,Daniela,Ewan,Fatima,George,Hannah,Imran,Joanna,Kwame,Lucy,Marcus,Nadia,Oliver,Patience,Rachel,Samuel,Tomasz,Usha,Victoria,William,Yasmin,Zoe,Aisling,Blessing,Connor,Deepa,Elena,Fraser,Grace,Hugh,Isla,Jamal,Kirsty,Leon,Maeve,Niamh,Owen,Precious,Rhona,Stuart,Tara,Una,Wendy,Alasdair,Chidi,Eilidh,Morag,Rory,Catriona,Finlay,Sorcha,Lewis,Ailsa,Magnus".split(",");
const LAST = "Okafor,Hughes,Reid,Popescu,Murray,Rahman,Barker,Whitfield,Sheikh,Kowalska,Mensah,Fletcher,Dean,Hussain,Carter,Moyo,Goddard,Adeyemi,Nowak,Patel,Lambert,Price,Karim,Hartley,Byrne,Eze,Walsh,Sharma,Marin,Sinclair,Holloway,Pemberton,Laing,Farah,Drummond,Bishop,Quinn,Doyle,Griffiths,Dube,Munro,Kerr,Ellison,Flynn,Tait,MacLeod,Obi,Ross,Buchan,Cairns,Lennox,Shaw,Gillespie,Orr,Innes,Strachan".split(",");

interface Plan {
  name: string; address: string; careType: "nursing" | "residential"; jurisdiction: "cqc" | "ci"; reg: string;
  units: { name: string; beds: number; acuity: [number, number, number, number]; rules: Record<ShiftKind, [number, number, number]> }[];
  team: [Role, "day" | "night" | "any", "permanent" | "bank", number][];
  history: number;
}
const ROWAN: Plan = {
  name: "Rowan Court Care Home", address: "12 Example Lane, Leeds", careType: "nursing", jurisdiction: "cqc", reg: "DEMO-CQC-001",
  units: [
    { name: "Willow", beds: 20, acuity: [2, 8, 10, 0], rules: { early: [4, 1, 1], late: [4, 1, 1], night: [2, 1, 0] } },
    { name: "Maple", beds: 16, acuity: [6, 7, 2, 0], rules: { early: [3, 0, 1], late: [3, 0, 1], night: [2, 0, 1] } },
  ],
  team: [["registered_nurse", "day", "permanent", 4], ["registered_nurse", "night", "permanent", 2], ["registered_nurse", "any", "bank", 1], ["senior_carer", "day", "permanent", 7], ["senior_carer", "night", "permanent", 2], ["senior_carer", "any", "bank", 1],
    ["care_assistant", "day", "permanent", 14], ["care_assistant", "night", "permanent", 4], ["care_assistant", "any", "bank", 3], ["manager", "day", "permanent", 1], ["ancillary", "day", "permanent", 3]],
  history: 14,
};
const GLEN: Plan = {
  name: "Glen Orrin House", address: "3 Sample Road, Inverness", careType: "residential", jurisdiction: "ci", reg: "DEMO-CS-001",
  units: [{ name: "Orrin", beds: 22, acuity: [8, 9, 3, 0], rules: { early: [3, 0, 1], late: [3, 0, 1], night: [2, 0, 1] } }],
  team: [["senior_carer", "day", "permanent", 4], ["senior_carer", "night", "permanent", 2], ["senior_carer", "any", "bank", 1], ["care_assistant", "day", "permanent", 9], ["care_assistant", "night", "permanent", 2], ["care_assistant", "any", "bank", 2], ["manager", "day", "permanent", 1], ["ancillary", "day", "permanent", 2]],
  history: 5,
};
interface Person { id: string; name: string; role: Role; pattern: "day" | "night" | "any"; employment: "permanent" | "bank"; max: number; unit: number; last: Date | null; week: number; days: number }

export async function seedDemo(d: Db, now: Date, log: (s: string) => void = () => {}, only?: "rowan") {
  const today = ukToday(now), pw = await hashSecret(DEMO.password), pin = await hashSecret(DEMO.pin);
  const actor = await d.tx(async (t) => {
    const [o] = await t.q("insert into organisations(name,trial_ends_on) values ('Hartwell Care (demo)',$1) returning id", [addDays(today, 30)]);
    const [u] = await t.q("insert into users(org_id,email,name,job_title,role,password_hash) values ($1,$2,$3,'Registered Manager','owner',$4) returning id", [o.id, DEMO.email, DEMO.name, pw]);
    return { id: u.id as string, name: DEMO.name, jobTitle: "Registered Manager", orgId: o.id as string };
  });
  let offset = 0;
  const homes: string[] = [];
  for (const plan of only ? [ROWAN] : [ROWAN, GLEN]) {
    log(`Creating ${plan.name}...`);
    homes.push(await seedHome(d, plan, actor, actor.orgId, now, pin, offset));
    offset += plan.team.reduce((n, x) => n + x[3], 0);
  }
  return { homeId: homes[0], homes, actor };
}

async function seedHome(d: Db, plan: Plan, actor: Actor, orgId: string, now: Date, pin: string, nameOffset: number) {
  const rnd = random(4711 + nameOffset), today = ukToday(now), thisWeek = mondayOf(today), first = addDays(thisWeek, -7 * plan.history);
  const people: Person[] = [];
  const { homeId, unitIds, tpl } = await d.tx(async (t) => {
    const homeId = await createHome(t, orgId, actor.name, { name: plan.name, address: plan.address, careType: plan.careType, jurisdiction: plan.jurisdiction, registrationNo: plan.reg, bedCount: plan.units.reduce((n, u) => n + u.beds, 0) }, first);
    await t.q("delete from units where home_id=$1", [homeId]);
    const unitIds: string[] = [];
    for (const [n, u] of plan.units.entries()) {
      const [r] = await t.q("insert into units(home_id,name,beds,sort) values ($1,$2,$3,$4) returning id", [homeId, u.name, u.beds, n]);
      unitIds.push(r.id);
      await insertMany(t, "staffing_rules", KINDS.map((k) => ({ unit_id: r.id, kind: k, min_staff: u.rules[k][0], min_rn: u.rules[k][1], min_med_senior: u.rules[k][2] })));
      const [low, medium, high, one_to_one] = u.acuity;
      await insertMany(t, "acuity_assessments", [{ unit_id: r.id, effective_from: first, low, medium, high, one_to_one, recorded_by: actor.name }]);
    }
    const tpl = Object.fromEntries((await t.q("select * from shift_templates where home_id=$1", [homeId])).map((x) => [x.kind, x])) as Record<ShiftKind, any>;
    const courses = await t.q("select * from courses where home_id=$1", [homeId]);

    const staff: any[] = [], training: any[] = [], sups: any[] = [];
    let n = 0;
    for (const [role, pattern, employment, count] of plan.team) for (let i = 0; i < count; i++, n++) {
      const id = crypto.randomUUID(), f = FIRST[(n + nameOffset) % FIRST.length], l = LAST[(n + nameOffset) % LAST.length];
      const care = role !== "manager" && role !== "ancillary", unit = role === "registered_nurse" ? 0 : n % plan.units.length;
      const hrs = employment === "bank" ? 0 : pattern === "night" ? 38 : 35;
      const start = addDays(first, -200 - Math.floor(rnd() * 1500));
      const letters = "ACDEFGHJKLM";
      staff.push({ id, home_id: homeId, employee_no: String(1001 + n), first_name: f, last_name: l, email: `${f}.${l}@staff.example`.toLowerCase(), phone: `07700 900${String(100 + n).slice(-3)}`, role, employment_type: employment, unit_id: care ? unitIds[unit] : null,
        contracted_minutes: hrs * 60, rate_pence: { registered_nurse: 2150, senior_carer: 1420, care_assistant: 1275, manager: 2400, ancillary: 1260 }[role], start_date: start, wtd_opt_out: n % 6 === 1, wtd_opt_out_date: n % 6 === 1 ? start : null,
        nmc_pin: role === "registered_nurse" ? `${String(10 + n).padStart(2, "0")}${letters[n % 11]}${String(1000 + n * 137).slice(-4)}E` : null, nmc_expiry: role === "registered_nurse" ? addDays(today, 120 + Math.floor(rnd() * 700)) : null,
        sssc_number: needsSssc({ jurisdiction: plan.jurisdiction }, role) ? String(3100000 + n * 811) : null, sssc_expiry: needsSssc({ jurisdiction: plan.jurisdiction }, role) ? addDays(today, 100 + Math.floor(rnd() * 900)) : null,
        check_type: plan.jurisdiction === "ci" ? "PVG" : "DBS", check_number: `DEMO${String(100000 + n * 379)}`, check_date: addDays(today, -Math.floor(150 + rnd() * 700)), pin_hash: pin });
      people.push({ id, name: `${f} ${l}`, role, pattern, employment, max: employment === "bank" ? 1440 : hrs * 60 + 30, unit, last: null, week: 0, days: 0 });
      for (const c of courses) if (c.roles.includes(role)) {
        // Completed before the demo history begins, so every past snapshot shows a record that already existed.
        const completed = addDays(first, -5 - Math.floor(rnd() * (c.validity_months >= 24 ? 330 : 90)));
        training.push({ staff_id: id, course_id: c.id, completed_on: completed, expires_on: addMonths(completed, c.validity_months), provider: "Demo Training Ltd", recorded_by: actor.name });
      }
      const held = addDays(today, -Math.floor(rnd() * 70)), app = addDays(today, -Math.floor(20 + rnd() * 330));
      sups.push({ staff_id: id, kind: "supervision", held_on: held, next_due: addDays(held, 63), supervisor: actor.name, notes: "" }, { staff_id: id, kind: "appraisal", held_on: app, next_due: addMonths(app, 12), supervisor: actor.name, notes: "" });
    }
    // Deliberate problems, so the demo has something to show.
    const pick = (role: Role, k = 0) => staff.filter((s) => s.role === role && s.employment_type === "permanent")[k];
    const course = (code: string) => courses.find((c) => c.code === code)!.id;
    const lapse = (s: any, code: string, expires: ISODate) => { const r = training.find((x) => x.staff_id === s.id && x.course_id === course(code)); if (r) { r.expires_on = expires; r.completed_on = addMonths(expires, -12); } };
    if (plan.careType === "nursing") pick("registered_nurse", 2).nmc_expiry = addDays(thisWeek, 9);
    else pick("senior_carer", 1).sssc_expiry = addDays(thisWeek, 10);
    lapse(pick("care_assistant", 3), "MOVING_HANDLING", addDays(thisWeek, -12));
    lapse(pick("care_assistant", 5), "IPC", addDays(thisWeek, -20));
    lapse(pick("senior_carer", 0), "MEDICATION", addDays(thisWeek, 24));
    lapse(pick("ancillary", 1), "FIRE", addDays(today, 41));
    pick("care_assistant", 6).check_date = addMonths(addDays(today, 48), -36);
    await insertMany(t, "staff", staff);
    await insertMany(t, "training_records", training);
    await insertMany(t, "supervisions", sups);
    const holiday = pick("care_assistant", 1);
    await insertMany(t, "staff_leave", [
      { staff_id: holiday.id, kind: "annual", from_date: addDays(thisWeek, 7), to_date: addDays(thisWeek, 13), minutes: 2100, status: "approved", decided_by: actor.name, decided_at: now },
      { staff_id: pick("care_assistant", 4).id, kind: "annual", from_date: addDays(thisWeek, -35), to_date: addDays(thisWeek, -29), minutes: 2100, status: "approved", decided_by: actor.name, decided_at: now },
      { staff_id: pick("care_assistant", 2).id, kind: "annual", from_date: addDays(thisWeek, 28), to_date: addDays(thisWeek, 34), minutes: 2100, status: "pending", decided_by: null, decided_at: null },
    ]);
    return { homeId, unitIds, tpl };
  });

  let agencyCover = 0;
  const paid = (k: ShiftKind) => (k === "night" ? 570 : 420);
  for (let w = first; w <= addDays(thisWeek, 7); w = addDays(w, 7)) {
    const isNext = w > thisWeek;
    // Plan the week: fill each unit shift with rested, available people, then agency for whatever is left.
    await d.tx(async (t) => {
      const wk = await lockWeek(t, homeId, w);
      const { input } = await loadWeek(t, homeId, w);
      const away = (id: string, date: ISODate) => input.leave.some((l) => l.staffId === id && date >= l.from && date <= l.to);
      for (const p of people) { p.week = 0; p.days = 0; }
      const rows: any[] = [];
      const worked = new Set<string>();
      for (const date of weekDates(w)) for (const kind of KINDS) for (const [u, unit] of plan.units.entries()) {
        const { start, end } = shiftInstants(date, tpl[kind].start_min, tpl[kind].end_min);
        const need = input.requirements.filter((r) => r.unitId === unitIds[u] && r.date === date && r.kind === kind).reduce((n, r) => n + r.directMinutes + r.indirectMinutes, 0);
        const size = Math.max(unit.rules[kind][0], Math.ceil(need / paid(kind)));
        const roles: Role[] = [...Array(unit.rules[kind][1]).fill("registered_nurse"), ...Array(unit.rules[kind][2]).fill("senior_carer")];
        while (roles.length < size) roles.push("care_assistant");
        for (const role of roles) {
          const free = people.filter((p) => p.role === role && (p.pattern === "any" || (p.pattern === "night") === (kind === "night")) && !worked.has(p.id + date) && !away(p.id, date)
            && (!p.last || +start - +p.last >= 11 * 3_600_000) && p.week + paid(kind) <= p.max && p.days < 5
            && !(role === "registered_nurse" && input.staff.find((s) => s.id === p.id)!.nmcExpiry! < date));
          free.sort((a, b) => Number(a.employment === "bank") - Number(b.employment === "bank") || Number(b.unit === u) - Number(a.unit === u) || a.week - b.week || rnd() - 0.5);
          const p = free[0], base = { home_id: homeId, week_id: wk.id, unit_id: unitIds[u], template_id: tpl[kind].id, shift_date: date, kind, start_min: tpl[kind].start_min, end_min: tpl[kind].end_min, break_min: tpl[kind].break_min };
          const none = { staff_id: null, agency_name: null, agency_worker: null, agency_role: null, agency_pin: null, agency_med_competent: false };
          if (p) { p.last = end; p.week += paid(kind); p.days++; worked.add(p.id + date); rows.push({ ...base, ...none, staff_id: p.id }); }
          else if (!isNext) rows.push({ ...base, ...none, agency_name: "Bridgepoint Staffing (demo)", agency_worker: `Agency worker ${1 + Math.floor(rnd() * 9)}`, agency_role: role, agency_pin: role === "registered_nurse" ? "18K2047E" : null, agency_med_competent: role === "senior_carer" });
        }
      }
      if (isNext) {
        // Leave next week as a draft with a missing nurse, a missing senior and a short turnaround.
        const drop = (kind: ShiftKind, role: Role, day: number) => { const i = rows.findIndex((r) => r.kind === kind && r.shift_date === addDays(w, day) && people.find((p) => p.id === r.staff_id)?.role === role); if (i >= 0) rows.splice(i, 1); };
        drop("late", "registered_nurse", 2); drop("early", "senior_carer", 4); drop("late", "care_assistant", 5);
        const late = rows.find((r) => r.kind === "late" && r.shift_date === w && people.find((p) => p.id === r.staff_id)?.role === "care_assistant" && !rows.some((x) => x.staff_id === r.staff_id && x.shift_date === addDays(w, 1)));
        if (late) rows.push({ ...late, shift_date: addDays(w, 1), kind: "early", template_id: tpl.early.id, start_min: 420, end_min: 870 });
      }
      await insertMany(t, "shifts", rows);
    });
    if (isNext) break;
    const publishedAt = new Date(+shiftInstants(addDays(w, -10), 600, 660).start + Math.floor(rnd() * 5 * 3_600_000));
    await d.tx(async (t) => {
      const a = assess(await loadWeek(t, homeId, w));
      const open = a.blockers.filter((b) => b.overridable);
      const lapsed = open.filter((b) => b.rule === "TRAINING_LAPSED"), rest = open.filter((b) => b.rule !== "TRAINING_LAPSED");
      const at = new Date(+publishedAt - 20 * 60_000);
      if (lapsed.length) await signOverrides(t, actor, homeId, w, { fingerprints: lapsed.map((b) => b.fingerprint), reasonCode: "TRAINING_BOOKED", mitigation: "Refresher booked. Works alongside a trained colleague and does not lead any hoist transfer until it is completed.", mitigationDue: addDays(w, 14), signedName: actor.name }, at);
      if (rest.length) await signOverrides(t, actor, homeId, w, { fingerprints: rest.map((b) => b.fingerprint), reasonCode: "AGENCY_UNAVAILABLE", mitigation: "Deputy manager on the floor for the affected period and activities rescheduled to protect care time.", mitigationDue: addDays(w, 6), signedName: actor.name }, at);
      if (w < addDays(thisWeek, -7)) await t.q(`insert into override_closures(override_id,note,closed_name,closed_at) select id,'Reviewed at the weekly staffing meeting. No incidents linked to these shifts.',$3,(week_start+8)::timestamp at time zone 'Europe/London' from overrides where home_id=$1 and week_start=$2`, [homeId, w, actor.name]);
      await publishWeek(t, actor, homeId, w, publishedAt);
    });
    // Sign off everything that ended more than about a day ago; the newest shifts are left for the user to do.
    await d.tx(async (t) => {
      const cutoff = +now - 26 * 3_600_000;
      const { rows } = await loadWeek(t, homeId, w);
      const byDay = new Map<string, SignOff[]>();
      const clocks: any[] = [];
      for (const r of rows) {
        const { start, end } = shiftInstants(r.shift_date, r.start_min, r.end_min);
        const sick = !!r.staff_id && rnd() < 0.03;
        const jitter = (at: Date, a: number, b: number) => new Date(+at + Math.round(a + rnd() * (b - a)) * 60_000);
        const cin = jitter(start, -8, 6), cout = jitter(end, -3, 14);
        if (r.staff_id && !sick && +start <= +now && +start > +now - 8 * 86_400_000) clocks.push({ home_id: homeId, staff_id: r.staff_id, shift_id: r.id, clock_in: +cin < +now ? cin : start, clock_out: +cout <= +now ? cout : null, source: "kiosk" });
        if (+end > cutoff) continue;
        const hm = (x: Date) => { const m = Math.round((+x - +shiftInstants(r.shift_date, 0, 1).start) / 60_000) % 1440; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
        const over = rnd() < 0.08 ? 30 : 0;
        const role = r.staff_id ? people.find((p) => p.id === r.staff_id)!.role : null;
        const bank = people.find((p) => p.employment === "bank" && p.role === role && p.week === 0);
        const mins = r.kind === "night" ? 570 : 420, how = rnd();
        const item: SignOff = sick
          ? { shiftId: r.id, outcome: "sickness", note: "Called in sick before the shift.", ...(how < 0.45 && bank ? { coverType: "bank" as const, coverStaffId: bank.id, coverMinutes: mins } : how < 0.85 ? { coverType: "agency" as const, coverName: `Agency worker ${1 + (agencyCover++ % 9)}`, coverAgency: "Bridgepoint Staffing (demo)", coverMinutes: mins } : {}) }
          : over ? { shiftId: r.id, outcome: "worked", end: hm(new Date(+end + over * 60_000)), note: "Stayed on for handover." } : { shiftId: r.id, outcome: "worked" };
        const list = byDay.get(r.shift_date) ?? [];
        list.push(item);
        byDay.set(r.shift_date, list);
      }
      for (const [date, items] of [...byDay].sort()) {
        const at = shiftInstants(addDays(date, 1), 660, 670).start;
        await signOff(t, actor, homeId, items, at > now ? now : at);
      }
      await insertMany(t, "attendance", clocks.filter((c, i, all) => c.clock_out || !all.slice(0, i).some((x) => x.staff_id === c.staff_id && !x.clock_out)));
    });
  }
  // Someone who came in without being on the rota, so the clock-in review has something to show.
  const extra = people.find((p) => p.role === "ancillary")!, came = shiftInstants(addDays(today, -1), 543, 788);
  await insertMany(d, "attendance", [{ home_id: homeId, staff_id: extra.id, shift_id: null, clock_in: came.start, clock_out: came.end, source: "kiosk" }]);
  const from = addMonths(`${today.slice(0, 8)}01`, -1), to = addDays(addMonths(from, 1), -1);
  if (from >= first && to < addDays(today, -3)) await d.tx((t) => closePeriod(t, actor, homeId, from, to, shiftInstants(addDays(to, 3), 600, 601).start));
  return homeId;
}
