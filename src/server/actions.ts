import { z } from "zod";
import { cookies, headers } from "next/headers";
import { PAY_TYPES } from "@/domain/payroll";
import { addDays, fmtDay, isDate, ukToday, weekday, mondayOf, daysBetween } from "@/domain/time";
import { MED_COURSE } from "@/domain/engine";
import { BANDS, KINDS, REASON_CODES, ROLES } from "@/domain/types";
import { currentUser, endSession, homeFor, KIOSK_COOKIE, login, passwordLink, setCookie, setPassword, startSession, type HomeRow, type User } from "./auth.ts";
import { TRIAL_DAYS } from "../domain/plans.ts";
import { hashSecret, newToken, sha256, verifySecret } from "./crypto.ts";
import { db, type Tx } from "./db.ts";
import { AppError, notFound } from "./errors.ts";
import { appUrl } from "./env.ts";
import { createHome, saveUnit } from "./setup.ts";
import { clearWeek, copyPreviousWeek, describeSlot, findCover, placeShift, publishWeek, removeShift, signOverrides } from "./rota.ts";
import { assertPeriodOpen, clock, closePeriod, reviewClock, signOff, voidUnplanned } from "./evidence.ts";
import { generatePack, loadPack } from "./audit.ts";
import { writeSummary } from "./summary.ts";
import { checkoutUrl, portalUrl, removeFile, sendEmail, syncHomeQuantity } from "./integrations.ts";
import { loadWeek } from "./week.ts";

const id = z.uuid();
const date = z.string().refine(isDate, "Enter a valid date.");
const optDate = z.union([date, z.literal("").transform(() => null), z.null()]).optional().transform((v) => v ?? null);
const monday = date.refine((d) => weekday(d) === 0, "The week must start on a Monday.");
const text = (max: number, min = 0) => z.string().trim().min(min, min ? "This can't be empty." : undefined).max(max);
const optText = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const kind = z.enum(["early", "late", "night"]);
const role = z.enum(ROLES as [string, ...string[]]) as z.ZodType<(typeof ROLES)[number]>;
const email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address."));
const password = z.string().min(10, "Use at least 10 characters.").max(200);
const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time such as 07:30.");

type Def = { schema: z.ZodType; run: (input: any, ctx: { user: User | null }) => Promise<unknown>; open?: boolean };
const actions: Record<string, Def> = {};

/** No sign-in needed. */
const open = <S extends z.ZodType>(name: string, schema: S, run: (i: z.output<S>) => Promise<unknown>) => { actions[name] = { schema, open: true, run }; };
/** Signed in, acting on the organisation. */
const org = <S extends z.ZodType>(name: string, schema: S, run: (i: z.output<S>, user: User) => Promise<unknown>, o: { owner?: boolean } = {}) => {
  actions[name] = { schema, run: async (i, { user }) => {
    if (o.owner && user!.role !== "owner") throw new AppError(403, "Only the account owner can do this.");
    return run(i, user!);
  } };
};
/** Signed in, acting on one home. The home is always checked against the user's organisation. */
const home = <S extends z.ZodRawShape>(name: string, shape: S, run: (t: Tx, i: z.output<z.ZodObject<S>> & { homeId: string }, c: { home: HomeRow; user: User }) => Promise<unknown>, o: { read?: boolean } = {}) => {
  actions[name] = { schema: z.object({ homeId: id, ...shape }), run: async (i, { user }) => {
    const h = await homeFor(user!, i.homeId);
    if (!o.read) {
      if (user!.role === "viewer") throw new AppError(403, "Your account can view records but not change them.");
      if (!user!.org.canWrite) throw new AppError(402, "Your trial or subscription has ended. Your records are still here to view and export. Subscribe to make changes.");
    }
    return (await db()).tx((t) => run(t, i, { home: h, user: user! }));
  } };
};
const actor = (u: User) => ({ id: u.id, name: u.name, jobTitle: u.jobTitle });
async function own(t: Tx, table: "staff" | "units" | "shift_templates" | "courses", rowId: string, homeId: string) {
  const [r] = await t.q(`select * from ${table} where id=$1 and home_id=$2`, [rowId, homeId]);
  if (!r) throw notFound("That record");
  return r;
}

// ---- Account ----
open("login", z.object({ email, password: z.string().max(200) }), async (i) => { await login(i.email, i.password); });
open("logout", z.object({}), async () => { await endSession(); });
const homeShape = {
  name: text(120, 2), address: text(300), careType: z.enum(["residential", "nursing"]), jurisdiction: z.enum(["cqc", "ci"]), registrationNo: text(40), bedCount: int(1, 300),
};
open("signup", z.object({ name: text(80, 2), email, password, jobTitle: text(80, 2), orgName: text(120, 2), home: z.object(homeShape) }), async (i) => {
  const hash = await hashSecret(i.password), today = ukToday();
  const r = await (await db()).tx(async (t) => {
    const [o] = await t.q("insert into organisations(name,trial_ends_on) values ($1,$2) returning id", [i.orgName, addDays(today, TRIAL_DAYS)]);
    const [u] = await t.q("insert into users(org_id,email,name,job_title,role,password_hash) values ($1,$2,$3,$4,'owner',$5) returning id", [o.id, i.email, i.name, i.jobTitle, hash]);
    return { userId: u.id as string, homeId: await createHome(t, o.id, i.name, i.home, mondayOf(today)) };
  });
  await startSession(r.userId);
  return { homeId: r.homeId };
});
open("forgotPassword", z.object({ email }), async (i) => {
  const [u] = await (await db()).q("select id,name from users where lower(email)=$1", [i.email]);
  if (u) {
    const [{ n }] = await (await db()).q("select count(*) n from password_tokens where user_id=$1 and used_at is null and expires_at>now()", [u.id]);
    if (Number(n) < 5) await sendEmail({ to: i.email, subject: "Reset your RotaGuard password", text: `Hello ${u.name},\n\nUse this link within 3 days to choose a new password:\n${await passwordLink(u.id)}\n\nIf you didn't ask for this, ignore this email.`, dedupe: "auth:reset" });
  }
});
open("setPassword", z.object({ token: z.string().min(20).max(100), password }), async (i) => { await setPassword(i.token, i.password); });

org("inviteUser", z.object({ email, name: text(80, 2), jobTitle: text(80, 2), role: z.enum(["manager", "viewer"]) }), async (i, u) => {
  const [r] = await (await db()).q("insert into users(org_id,email,name,job_title,role) values ($1,$2,$3,$4,$5) returning id", [u.orgId, i.email, i.name, i.jobTitle, i.role]);
  const link = await passwordLink(r.id, 7);
  const status = await sendEmail({ to: i.email, subject: `${u.name} has invited you to RotaGuard`, text: `Hello ${i.name},\n\n${u.name} has given you access to ${u.org.name} on RotaGuard. Choose a password within 7 days:\n${link}`, dedupe: "auth:invite" });
  // If the email couldn't go out, the owner is given the link to pass on themselves.
  return { emailed: status === "sent", link: status === "sent" ? null : link };
}, { owner: true });
org("removeUser", z.object({ userId: id }), async (i, u) => {
  if (i.userId === u.id) throw new AppError(409, "You can't remove your own account.");
  const r = await (await db()).q("delete from users where id=$1 and org_id=$2 and role<>'owner' returning id", [i.userId, u.orgId]);
  if (!r.length) throw notFound("That user");
}, { owner: true });
org("addHome", z.object(homeShape), async (i, u) => {
  if (!u.org.canWrite) throw new AppError(402, "Subscribe to add another home.");
  const d = await db();
  const r = await d.tx(async (t) => {
    const [o] = await t.q("select * from organisations where id=$1 for update", [u.orgId]);
    const [{ n }] = await t.q("select count(*) n from homes where org_id=$1", [u.orgId]);
    if (o.plan === "single" && Number(n) >= 1) throw new AppError(409, "Your Single Home plan covers one home. Switch to Multi-Facility to add another.");
    return { homeId: await createHome(t, u.orgId, u.name, i, mondayOf(ukToday())), sub: o.stripe_subscription_id, plan: o.plan, n: Number(n) + 1 };
  });
  if (r.plan === "multi") await syncHomeQuantity(r.sub, r.n);
  return { homeId: r.homeId };
}, { owner: true });
org("checkout", z.object({ plan: z.enum(["single", "multi"]) }), async (i, u) => {
  const d = await db();
  const [o] = await d.q("select stripe_customer_id, stripe_subscription_id, billing_status, (select count(*) from homes where org_id=$1) n from organisations where id=$1", [u.orgId]);
  if (o.stripe_subscription_id && o.billing_status !== "cancelled") throw new AppError(409, "You already have a subscription. Use Manage billing to change it.");
  return { url: await checkoutUrl({ id: u.orgId, email: u.email, customerId: o.stripe_customer_id }, i.plan, Number(o.n)) };
}, { owner: true });
org("billingPortal", z.object({}), async (_, u) => {
  const [o] = await (await db()).q("select stripe_customer_id from organisations where id=$1", [u.orgId]);
  if (!o.stripe_customer_id) throw new AppError(409, "There is no subscription to manage yet.");
  return { url: await portalUrl(o.stripe_customer_id) };
}, { owner: true });

// ---- Module 1: home, units, shift patterns, minimums ----
home("saveHome", { ...homeShape, maxWeekHours: z.coerce.number().min(1).max(168), checkRenewalMonths: int(1, 120) }, async (t, i) => {
  await t.q("update homes set name=$2,address=$3,care_type=$4,jurisdiction=$5,registration_no=$6,bed_count=$7,max_week_minutes=$8,check_renewal_months=$9 where id=$1",
    [i.homeId, i.name, i.address, i.careType, i.jurisdiction, i.registrationNo, i.bedCount, Math.round(i.maxWeekHours * 60), i.checkRenewalMonths]);
});
home("saveUnit", { unitId: id.nullish(), name: text(80, 1), beds: int(1, 300) }, async (t, i, { home: h }) => {
  if (!i.unitId) return { unitId: await saveUnit(t, i.homeId, i, h.care_type === "nursing") };
  await own(t, "units", i.unitId, i.homeId);
  await t.q("update units set name=$2,beds=$3 where id=$1", [i.unitId, i.name, i.beds]);
  return { unitId: i.unitId };
});
home("archiveUnit", { unitId: id }, async (t, i) => {
  await own(t, "units", i.unitId, i.homeId);
  const [{ n }] = await t.q("select count(*) n from units where home_id=$1 and not archived and id<>$2", [i.homeId, i.unitId]);
  if (!Number(n)) throw new AppError(409, "A home needs at least one unit.");
  const [{ f }] = await t.q("select count(*) f from shifts where unit_id=$1 and shift_date>=$2", [i.unitId, ukToday()]);
  if (Number(f)) throw new AppError(409, `Move the ${f} upcoming shifts on this unit first.`);
  await t.q("update units set archived=true where id=$1", [i.unitId]);
});
home("saveTemplate", { templateId: id.nullish(), name: text(60, 1), kind, start: clockTime, end: clockTime, breakMin: int(0, 240), standard: z.boolean() }, async (t, i) => {
  const m = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  const len = (m(i.end) - m(i.start) + 1440) % 1440 || 1440;
  if (len > 16 * 60) throw new AppError(400, "A shift can't be longer than 16 hours. Check the start and finish times.");
  if (i.breakMin >= len) throw new AppError(400, "The break is longer than the shift.");
  if (i.templateId) await own(t, "shift_templates", i.templateId, i.homeId);
  if (i.standard) await t.q("update shift_templates set is_standard=false where home_id=$1 and kind=$2 and id is distinct from $3", [i.homeId, i.kind, i.templateId ?? null]);
  const v = [i.name, i.kind, m(i.start), m(i.end), i.breakMin, i.standard];
  // Shifts already on a rota keep their own copy of the times, so editing a pattern changes only future shifts.
  if (i.templateId) await t.q("update shift_templates set name=$2,kind=$3,start_min=$4,end_min=$5,break_min=$6,is_standard=$7 where id=$1", [i.templateId, ...v]);
  else await t.q("insert into shift_templates(home_id,name,kind,start_min,end_min,break_min,is_standard) values ($1,$2,$3,$4,$5,$6,$7)", [i.homeId, ...v]);
});
home("archiveTemplate", { templateId: id }, async (t, i) => {
  const r = await own(t, "shift_templates", i.templateId, i.homeId);
  if (r.is_standard) throw new AppError(409, "Make another pattern the standard for this shift type first.");
  await t.q("update shift_templates set archived=true where id=$1", [i.templateId]);
});
home("saveRules", { rules: z.array(z.object({ unitId: id, kind, minStaff: int(0, 60), minRn: int(0, 20), minMedSenior: int(0, 20) })).max(300) }, async (t, i) => {
  for (const r of i.rules) {
    await own(t, "units", r.unitId, i.homeId);
    await t.q(`insert into staffing_rules(unit_id,kind,min_staff,min_rn,min_med_senior) values ($1,$2,$3,$4,$5)
      on conflict (unit_id,kind) do update set min_staff=excluded.min_staff,min_rn=excluded.min_rn,min_med_senior=excluded.min_med_senior`, [r.unitId, r.kind, r.minStaff, r.minRn, r.minMedSenior]);
  }
});

// ---- Module 2: staff ----
home("saveStaff", {
  staffId: id.nullish(), employeeNo: text(30, 1), firstName: text(60, 1), lastName: text(60, 1), email: z.union([z.literal(""), email]), phone: text(40), role,
  employmentType: z.enum(["permanent", "bank"]), unitId: z.union([id, z.literal("").transform(() => null)]).nullish(), contractedHours: z.coerce.number().min(0).max(100),
  hourlyRate: z.union([z.literal("").transform(() => null), z.coerce.number().min(0).max(1000)]).nullish(), startDate: date, leaveDate: optDate,
  wtdOptOut: z.boolean(), wtdOptOutDate: optDate, nmcPin: optText(20), nmcExpiry: optDate, ssscNumber: optText(20), ssscExpiry: optDate, checkType: z.enum(["DBS", "PVG"]), checkNumber: text(40), checkDate: optDate,
}, async (t, i) => {
  if (i.wtdOptOut && !i.wtdOptOutDate) throw new AppError(400, "Enter the date the 48-hour opt-out was signed.");
  if (i.leaveDate && i.leaveDate < i.startDate) throw new AppError(400, "The leaving date is before the start date.");
  if (i.role === "registered_nurse" && i.nmcPin && !/^\d{2}[A-Z]\d{4}[A-Z]$/i.test(i.nmcPin)) throw new AppError(400, "An NMC PIN looks like 12A3456E: two digits, a letter, four digits, a letter.");
  if (i.unitId) await own(t, "units", i.unitId, i.homeId);
  const v = { employee_no: i.employeeNo, first_name: i.firstName, last_name: i.lastName, email: i.email, phone: i.phone, role: i.role, employment_type: i.employmentType, unit_id: i.unitId ?? null,
    contracted_minutes: Math.round(i.contractedHours * 60), rate_pence: i.hourlyRate == null ? null : Math.round(i.hourlyRate * 100), start_date: i.startDate, leave_date: i.leaveDate, wtd_opt_out: i.wtdOptOut, wtd_opt_out_date: i.wtdOptOut ? i.wtdOptOutDate : null,
    nmc_pin: i.nmcPin?.toUpperCase() ?? null, nmc_expiry: i.nmcExpiry, sssc_number: i.ssscNumber, sssc_expiry: i.ssscExpiry, check_type: i.checkType, check_number: i.checkNumber, check_date: i.checkDate };
  if (!i.staffId) return { staffId: (await t.q(`insert into staff(home_id,${Object.keys(v).join(",")}) values ($1,${Object.keys(v).map((_, n) => `$${n + 2}`).join(",")}) returning id`, [i.homeId, ...Object.values(v)]))[0].id };
  await own(t, "staff", i.staffId, i.homeId);
  await t.q(`update staff set ${Object.keys(v).map((k, n) => `${k}=$${n + 2}`).join(",")},updated_at=now() where id=$1`, [i.staffId, ...Object.values(v)]);
  return { staffId: i.staffId };
});
home("deleteStaff", { staffId: id }, async (t, i) => {
  const s = await own(t, "staff", i.staffId, i.homeId);
  const [{ n }] = await t.q("select (select count(*) from shifts where staff_id=$1)+(select count(*) from snap_credentials where staff_id=$1)+(select count(*) from attendance where staff_id=$1) n", [i.staffId]);
  if (Number(n)) throw new AppError(409, `${s.first_name} ${s.last_name} appears on rotas or signed records, so they must be kept. Set a leaving date instead.`);
  await t.q("delete from staff where id=$1", [i.staffId]);
});
home("setPin", { staffId: id, pin: z.string().regex(/^\d{4}$/, "The PIN must be 4 digits.") }, async (t, i) => {
  await own(t, "staff", i.staffId, i.homeId);
  if (/^(\d)\1{3}$/.test(i.pin) || "0123456789".includes(i.pin) || "9876543210".includes(i.pin)) throw new AppError(400, "Choose a PIN that's harder to guess.");
  await t.q("update staff set pin_hash=$2,pin_failed=0,pin_locked_until=null where id=$1", [i.staffId, await hashSecret(i.pin)]);
});

// ---- Module 3: training, supervision, leave ----
home("recordTraining", { staffIds: z.array(id).min(1, "Choose at least one person.").max(200), courseId: id, completedOn: date, provider: text(120) }, async (t, i, { user }) => {
  if (i.completedOn > ukToday()) throw new AppError(400, "The completion date can't be in the future.");
  const c = await own(t, "courses", i.courseId, i.homeId);
  for (const s of i.staffIds) {
    await own(t, "staff", s, i.homeId);
    await t.q("insert into training_records(staff_id,course_id,completed_on,expires_on,provider,recorded_by) values ($1,$2,$3,($3::date+make_interval(months=>$4))::date,$5,$6)", [s, i.courseId, i.completedOn, c.validity_months, i.provider, user.name]);
  }
  return { recorded: i.staffIds.length };
});
home("updateTraining", { recordId: id, completedOn: date, provider: text(120) }, async (t, i, { user }) => {
  if (i.completedOn > ukToday()) throw new AppError(400, "The completion date can't be in the future.");
  const r = await t.q(`update training_records tr set completed_on=$3::date,expires_on=($3::date+make_interval(months=>c.validity_months))::date,provider=$4,recorded_by=$5,recorded_at=now()
    from staff s, courses c where tr.id=$1 and s.id=tr.staff_id and c.id=tr.course_id and s.home_id=$2 returning tr.id`, [i.recordId, i.homeId, i.completedOn, i.provider, user.name]);
  if (!r.length) throw notFound("That training record");
});
home("deleteTraining", { recordId: id }, async (t, i) => {
  const r = await t.q("delete from training_records tr using staff s where tr.id=$1 and s.id=tr.staff_id and s.home_id=$2 returning tr.id", [i.recordId, i.homeId]);
  if (!r.length) throw notFound("That training record");
});
home("saveCourse", { courseId: id.nullish(), name: text(80, 2), validityMonths: int(1, 120), severity: z.enum(["red", "amber"]), roles: z.array(role).min(1, "Choose at least one role.") }, async (t, i) => {
  if (i.courseId) { await own(t, "courses", i.courseId, i.homeId); await t.q("update courses set name=$2,validity_months=$3,severity=$4,roles=$5 where id=$1", [i.courseId, i.name, i.validityMonths, i.severity, i.roles]); return; }
  const code = i.name.toUpperCase().replace(/[^A-Z0-9]+/g, "_").slice(0, 40);
  const [same] = await t.q("select id,archived from courses where home_id=$1 and code=$2", [i.homeId, code]);
  if (same && !same.archived) throw new AppError(409, "There is already a course with that name.");
  // Adding an archived course again brings it back with its training records.
  if (same) { await t.q("update courses set name=$2,validity_months=$3,severity=$4,roles=$5,archived=false where id=$1", [same.id, i.name, i.validityMonths, i.severity, i.roles]); return; }
  await t.q("insert into courses(home_id,code,name,validity_months,severity,roles,sort) values ($1,$2,$3,$4,$5,$6,(select count(*) from courses where home_id=$1))", [i.homeId, code, i.name, i.validityMonths, i.severity, i.roles]);
});
home("archiveCourse", { courseId: id }, async (t, i) => {
  const c = await own(t, "courses", i.courseId, i.homeId);
  if (c.code === MED_COURSE) throw new AppError(409, "Medication training decides which senior carers count as medication-competent, so it can't be archived. You can still edit it.");
  await t.q("update courses set archived=true where id=$1", [i.courseId]);
});
home("deleteSupervision", { supervisionId: id }, async (t, i) => {
  const r = await t.q("delete from supervisions v using staff s where v.id=$1 and s.id=v.staff_id and s.home_id=$2 returning v.id", [i.supervisionId, i.homeId]);
  if (!r.length) throw notFound("That meeting");
});
home("recordSupervision", { supervisionId: id.nullish(), staffId: id, kind: z.enum(["supervision", "appraisal"]), heldOn: date, nextDue: date, supervisor: text(80, 2), notes: text(2000) }, async (t, i) => {
  await own(t, "staff", i.staffId, i.homeId);
  if (i.heldOn > ukToday()) throw new AppError(400, "The meeting date can't be in the future.");
  if (i.nextDue <= i.heldOn) throw new AppError(400, "The next date must be after this meeting.");
  if (i.supervisionId) {
    const r = await t.q("update supervisions set kind=$3,held_on=$4,next_due=$5,supervisor=$6,notes=$7,recorded_at=now() where id=$1 and staff_id=$2 returning id", [i.supervisionId, i.staffId, i.kind, i.heldOn, i.nextDue, i.supervisor, i.notes]);
    if (!r.length) throw notFound("That meeting");
    return;
  }
  await t.q("insert into supervisions(staff_id,kind,held_on,next_due,supervisor,notes) values ($1,$2,$3,$4,$5,$6)", [i.staffId, i.kind, i.heldOn, i.nextDue, i.supervisor, i.notes]);
});
home("addLeave", { staffId: id, kind: z.enum(["annual", "sick", "unpaid", "other"]), from: date, to: date, hours: z.coerce.number().min(0).max(2000), approved: z.boolean().default(true) }, async (t, i, { user }) => {
  await own(t, "staff", i.staffId, i.homeId);
  if (i.to < i.from) throw new AppError(400, "The last day is before the first day.");
  const [clash] = await t.q("select 1 from staff_leave where staff_id=$1 and status<>'declined' and from_date<=$3 and to_date>=$2", [i.staffId, i.from, i.to]);
  if (clash) throw new AppError(409, "These dates overlap leave that is already recorded.");
  await assertPeriodOpen(t, i.homeId, i.from);
  await t.q("insert into staff_leave(staff_id,kind,from_date,to_date,minutes,status,decided_by,decided_at) values ($1,$2,$3,$4,$5,$6,$7,case when $6='approved' then now() end)", [i.staffId, i.kind, i.from, i.to, Math.round(i.hours * 60), i.approved ? "approved" : "pending", i.approved ? user.name : null]);
});
home("deleteLeave", { leaveId: id }, async (t, i) => {
  const [l] = await t.q("select l.from_date from staff_leave l join staff s on s.id=l.staff_id where l.id=$1 and s.home_id=$2", [i.leaveId, i.homeId]);
  if (!l) throw notFound("That leave");
  await assertPeriodOpen(t, i.homeId, l.from_date);
  await t.q("delete from staff_leave where id=$1", [i.leaveId]);
});
home("decideLeave", { leaveId: id, approve: z.boolean() }, async (t, i, { user }) => {
  const [l] = await t.q("select l.* from staff_leave l join staff s on s.id=l.staff_id where l.id=$1 and s.home_id=$2 for update of l", [i.leaveId, i.homeId]);
  if (!l) throw notFound("That leave");
  if (l.status !== "pending") throw new AppError(409, "That leave has already been decided.");
  if (i.approve) await assertPeriodOpen(t, i.homeId, l.from_date);
  await t.q("update staff_leave set status=$2,decided_by=$3,decided_at=now() where id=$1", [i.leaveId, i.approve ? "approved" : "declined", user.name]);
});
home("deleteDocument", { documentId: id }, async (t, i) => {
  const [f] = await t.q("delete from documents where id=$1 and home_id=$2 returning storage_key", [i.documentId, i.homeId]);
  if (!f) throw notFound("That document");
  // Still inside the transaction: if the file can't be removed, the record stays.
  await removeFile(f.storage_key);
});

// ---- Modules 4 to 7: rota ----
const agency = z.object({ name: text(80, 2), worker: text(80, 2), role, pin: optText(20), medCompetent: z.boolean().default(false) });
const slot = { weekStart: monday, unitId: id, templateId: id, date };
home("assignShift", { ...slot, staffId: id.nullish(), agency: agency.nullish() }, (t, i) => placeShift(t, i));
home("moveShift", { ...slot, shiftId: id }, (t, i) => placeShift(t, i));
home("removeShift", { shiftId: id }, (t, i) => removeShift(t, i.homeId, i.shiftId));
home("copyWeek", { weekStart: monday }, (t, i) => copyPreviousWeek(t, i.homeId, i.weekStart));
home("clearWeek", { weekStart: monday }, (t, i) => clearWeek(t, i.homeId, i.weekStart));
home("publishWeek", { weekStart: monday }, (t, i, { user }) => publishWeek(t, actor(user), i.homeId, i.weekStart));
home("findCover", slot, (t, i) => findCover(t, i.homeId, i.weekStart, i.unitId, i.templateId, i.date), { read: true });
actions.offerShift = { schema: z.object({ homeId: id, ...slot, staffIds: z.array(id).min(1).max(20) }), run: async (i, { user }) => {
  const h = await homeFor(user!, i.homeId);
  if (user!.role === "viewer" || !user!.org.canWrite) throw new AppError(403, "Your account can't send shift offers.");
  const d = await db();
  const w = await loadWeek(d, h.id, i.weekStart);
  const tpl = w.templates.find((x) => x.id === i.templateId), unit = w.units.find((u) => u.id === i.unitId);
  if (!tpl || !unit) throw notFound("That shift");
  const eligible = new Set((await findCover(d, h.id, i.weekStart, i.unitId, i.templateId, i.date)).map((x) => x.id));
  const count = { sent: 0, logged: 0, duplicate: 0, failed: 0 };
  for (const s of w.staff.filter((x) => i.staffIds.includes(x.id) && x.email && eligible.has(x.id))) {
    count[await sendEmail({ homeId: h.id, to: s.email, dedupe: `offer:${s.id}:${i.date}:${i.templateId}:${i.unitId}`, subject: `Shift available at ${h.name}: ${fmtDay(i.date)}`,
      text: `Hello ${s.name.split(" ")[0]},\n\nWe have a ${describeSlot(tpl, i.date, unit.name)}.\n\nIf you'd like it, please contact ${user!.name} at the home. It isn't yours until a manager confirms it.` })]++;
  }
  return count;
} };
home("signOverride", { weekStart: monday, fingerprints: z.array(z.string().max(4000)).min(1).max(50), reasonCode: z.enum(Object.keys(REASON_CODES) as [string, ...string[]]),
  mitigation: z.string().trim().min(10, "Describe the mitigation or compensatory rest in at least 10 characters.").max(1000), mitigationDue: date, signedName: text(80, 2), confirm: z.literal(true, "Tick the box to sign.") }, (t, i, { user }) => {
  if (i.signedName.toLowerCase() !== user.name.toLowerCase()) throw new AppError(400, `Type your own name, ${user.name}, to sign.`);
  return signOverrides(t, actor(user), i.homeId, i.weekStart, { ...i, signedName: user.name });
});
home("closeOverride", { overrideId: id, note: text(1000, 3) }, async (t, i, { user }) => {
  const [o] = await t.q("select 1 from overrides where id=$1 and home_id=$2", [i.overrideId, i.homeId]);
  if (!o) throw notFound("That override");
  await t.q("insert into override_closures(override_id,note,closed_name) values ($1,$2,$3)", [i.overrideId, i.note, user.name]);
});

// ---- Module 8 ----
const signItem = z.object({ shiftId: id, outcome: z.enum(["worked", "sickness", "no_show", "cancelled"]), start: clockTime.optional(), end: clockTime.optional(), breakMin: int(0, 240).optional(),
  coverType: z.enum(["none", "bank", "agency"]).optional(), coverStaffId: z.union([id, z.literal("").transform(() => null)]).nullish(), coverName: text(80).optional(), coverAgency: text(80).optional(), coverMinutes: int(0, 960).optional(), note: text(500).optional() });
home("signOff", { items: z.array(signItem).min(1).max(400) }, (t, i, { user }) => signOff(t, actor(user), i.homeId, i.items));
home("reviewClock", { attendanceId: id, decision: z.enum(["link", "extra", "dismiss"]), shiftId: z.union([id, z.literal("").transform(() => null)]).nullish(), unitId: z.union([id, z.literal("").transform(() => null)]).nullish(),
  start: clockTime.optional(), end: clockTime.optional(), breakMin: int(0, 240).optional(), note: text(500).default("") }, (t, i, { user }) => reviewClock(t, actor(user), i.homeId, i));
home("voidUnplanned", { workId: id, note: text(500, 3) }, (t, i, { user }) => voidUnplanned(t, actor(user), i.homeId, i.workId, i.note));

// ---- Modules 10 and 11 ----
const range = { from: monday, to: monday };
actions.generatePack = { schema: z.object({ homeId: id, ...range }), run: async (i, { user }) => {
  // Allowed for viewers and lapsed accounts: a home must always be able to show its evidence.
  const h = await homeFor(user!, i.homeId);
  if (i.to < i.from || daysBetween(i.from, i.to) > 51 * 7) throw new AppError(400, "Choose a period of up to 52 weeks.");
  return { packId: (await (await db()).tx((t) => generatePack(t, user!, h.id, i.from, i.to))).id };
} };
actions.writeSummary = { schema: z.object({ homeId: id, packId: id }), run: async (i, { user }) => {
  const h = await homeFor(user!, i.homeId), d = await db();
  const p = await loadPack(d, h.id, i.packId);
  if (p.summary) return { source: p.summary.source };
  const s = await writeSummary(p.content);
  await d.q("insert into audit_summaries(pack_id,body,source,model,input_tokens,output_tokens,note) values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing", [i.packId, s.body, s.source, s.model, s.input, s.output, s.note]);
  return { source: s.source };
} };

// ---- Module 12 ----
home("saveAcuity", { unitId: id, effectiveFrom: date, low: int(0, 300), medium: int(0, 300), high: int(0, 300), one_to_one: int(0, 300) }, async (t, i, { user }) => {
  const u = await own(t, "units", i.unitId, i.homeId);
  const total = i.low + i.medium + i.high + i.one_to_one;
  if (total > u.beds) throw new AppError(400, `${u.name} has ${u.beds} beds, but these figures add up to ${total} residents.`);
  await t.q("insert into acuity_assessments(unit_id,effective_from,low,medium,high,one_to_one,recorded_by) values ($1,$2,$3,$4,$5,$6,$7)", [i.unitId, i.effectiveFrom, i.low, i.medium, i.high, i.one_to_one, user.name]);
});
const rate = z.object({ direct: int(0, 960), indirect: int(0, 960) });
home("saveRates", { effectiveFrom: date, rates: z.object(Object.fromEntries(BANDS.map((b) => [b, z.object(Object.fromEntries(KINDS.map((k) => [k, rate])))]))) }, async (t, i, { user }) => {
  await t.q("insert into acuity_rates(home_id,effective_from,rates,recorded_by) values ($1,$2,$3,$4)", [i.homeId, i.effectiveFrom, JSON.stringify(i.rates), user.name]);
});

// ---- Module 13 ----
home("pairKiosk", {}, async (t, i) => {
  const token = newToken();
  await t.q("update homes set kiosk_token_hash=$2 where id=$1", [i.homeId, sha256(token)]);
  return { link: `${appUrl()}/kiosk/pair?token=${token}` };
});
home("unpairKiosk", {}, async (t, i) => { await t.q("update homes set kiosk_token_hash=null where id=$1", [i.homeId]); });
export async function kioskHome() {
  const token = (await cookies()).get(KIOSK_COOKIE)?.value;
  if (!token) return null;
  const [h] = await (await db()).q<{ id: string; name: string }>("select id,name from homes where kiosk_token_hash=$1", [sha256(token)]);
  return h ?? null;
}
open("kioskPair", z.object({ token: z.string().min(20).max(100) }), async (i) => {
  const [h] = await (await db()).q("select id from homes where kiosk_token_hash=$1", [sha256(i.token)]);
  if (!h) throw new AppError(400, "This link is no longer valid. Ask a manager for a new one.");
  await setCookie(KIOSK_COOKIE, i.token, 365);
});
open("kioskClock", z.object({ staffId: id, pin: z.string().regex(/^\d{4}$/) }), async (i) => {
  const h = await kioskHome();
  if (!h) throw new AppError(401, "This device isn't linked to a home any more. Ask a manager for a new link.");
  const mobile = /Mobi/i.test((await headers()).get("user-agent") ?? "");
  const d = await db();
  // The failed-attempt count is saved in its own transaction so that refusing the clock-in can't undo it.
  const bad = await d.tx(async (t) => {
    const [s] = await t.q("select * from staff where id=$1 and home_id=$2 and (leave_date is null or leave_date>=$3) for update", [i.staffId, h.id, ukToday()]);
    if (!s || !s.pin_hash) return new AppError(401, "No PIN is set for this name. Ask a manager.");
    if (s.pin_locked_until && +new Date(s.pin_locked_until) > Date.now()) return new AppError(429, "Too many wrong PINs. Try again in 15 minutes or ask a manager.");
    if (await verifySecret(i.pin, s.pin_hash)) { await t.q("update staff set pin_failed=0,pin_locked_until=null where id=$1", [s.id]); return null; }
    const lock = s.pin_failed >= 4;
    await t.q("update staff set pin_failed=$2,pin_locked_until=case when $3::boolean then now()+interval '15 minutes' end where id=$1", [s.id, lock ? 0 : s.pin_failed + 1, lock]);
    return new AppError(401, "That PIN isn't right. Try again.");
  });
  if (bad) throw bad;
  return d.tx((t) => clock(t, h.id, i.staffId, mobile ? "mobile" : "kiosk"));
});

// ---- Module 14 ----
home("closePeriod", { from: date, to: date }, (t, i, { user }) => {
  if (i.to < i.from || daysBetween(i.from, i.to) > 34) throw new AppError(400, "A pay period can be up to 35 days.");
  return closePeriod(t, actor(user), i.homeId, i.from, i.to);
});
const refs = z.object(Object.fromEntries(PAY_TYPES.map((p) => [p, text(60, 1)])));
home("savePayroll", { nightStart: clockTime, nightEnd: clockTime, overtimeMultiplier: z.coerce.number().min(1).max(4), nightPounds: z.coerce.number().min(0).max(100), weekendPounds: z.coerce.number().min(0).max(100), sage: refs, xero: refs }, async (t, i) => {
  const m = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  await t.q("update homes set payroll_config=$2 where id=$1", [i.homeId, JSON.stringify({ nightStart: m(i.nightStart), nightEnd: m(i.nightEnd), overtimeMultiplier: i.overtimeMultiplier, nightPence: Math.round(i.nightPounds * 100), weekendPence: Math.round(i.weekendPounds * 100), sage: i.sage, xero: i.xero })]);
});

export async function runAction(name: string, body: unknown) {
  const def = Object.hasOwn(actions, name) ? actions[name] : undefined;
  if (!def) throw notFound("That action");
  const user = def.open ? null : await currentUser();
  if (!def.open && !user) throw new AppError(401, "Please sign in again.");
  const parsed = def.schema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = String(issue.path.at(-1) ?? "").replace(/([A-Z])/g, " $1").toLowerCase();
    const plain = /^(Invalid|Too|Expected)/.test(issue.message) ? `Check ${field || "the form"}: that value isn't allowed.` : issue.message;
    throw new AppError(400, plain, { field: issue.path.join(".") });
  }
  return (await def.run(parsed.data, { user })) ?? {};
}
