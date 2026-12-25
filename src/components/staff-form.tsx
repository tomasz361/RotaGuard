"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ActionForm, Check, Field, Modal } from "./ui";
import { ROLE_LABEL, ROLES } from "@/domain/types";

export function StaffForm({ homeId, ci, units, s, onDone }: { homeId: string; ci: boolean; units: { id: string; name: string }[]; s?: any; onDone?: (id: string) => void }) {
  const [role, setRole] = useState(s?.role ?? "care_assistant"), [opt, setOpt] = useState<boolean>(s?.wtd_opt_out ?? false);
  const v = (k: string) => s?.[k] ?? "";
  return <ActionForm action="saveStaff" ok="Staff record saved." submit={s ? "Save changes" : "Add staff member"} extra={{ homeId, staffId: s?.id ?? null }} map={(f) => ({ nmcPin: null, nmcExpiry: null, ssscNumber: null, ssscExpiry: null, wtdOptOutDate: null, ...f, wtdOptOut: opt })} onDone={(r) => onDone?.(r.staffId)}>
    <fieldset><legend>Employment</legend><div className="grid2">
      <Field label="First name"><input name="firstName" required defaultValue={v("first_name")} /></Field><Field label="Last name"><input name="lastName" required defaultValue={v("last_name")} /></Field><Field label="Employee number" hint="Must match your payroll software"><input name="employeeNo" required defaultValue={v("employee_no")} /></Field>
      <Field label="Role"><select name="role" value={role} onChange={(e) => setRole(e.target.value)}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></Field>
      <Field label="Employment type"><select name="employmentType" defaultValue={s?.employment_type ?? "permanent"}><option value="permanent">Permanent</option><option value="bank">Bank</option></select></Field><Field label="Usual unit"><select name="unitId" defaultValue={v("unit_id")}><option value="">Any unit</option>{units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
      <Field label="Contracted hours a week"><input name="contractedHours" type="number" step="0.25" min="0" max="100" required defaultValue={s ? s.contracted_minutes / 60 : 35} /></Field><Field label="Hourly rate (£)" hint="Optional. Used in payroll exports"><input name="hourlyRate" type="number" step="0.01" min="0" defaultValue={s?.rate_pence != null ? (s.rate_pence / 100).toFixed(2) : ""} /></Field>
      <Field label="Start date"><input name="startDate" type="date" required defaultValue={v("start_date")} /></Field><Field label="Leaving date"><input name="leaveDate" type="date" defaultValue={v("leave_date")} /></Field><Field label="Email"><input name="email" type="email" defaultValue={v("email")} /></Field><Field label="Phone"><input name="phone" type="tel" defaultValue={v("phone")} /></Field></div></fieldset>
    <fieldset><legend>Working time</legend><Check label="Has signed a 48-hour opt-out" checked={opt} onChange={setOpt} />{opt && <Field label="Date signed"><input name="wtdOptOutDate" type="date" required defaultValue={v("wtd_opt_out_date")} /></Field>}</fieldset>
    <fieldset><legend>Registration and checks</legend><div className="grid2">
      {role === "registered_nurse" && <><Field label="NMC PIN"><input name="nmcPin" placeholder="12A3456E" defaultValue={v("nmc_pin")} /></Field><Field label="NMC expiry"><input name="nmcExpiry" type="date" defaultValue={v("nmc_expiry")} /></Field></>}
      {ci && role !== "registered_nurse" && role !== "ancillary" && <><Field label="SSSC number"><input name="ssscNumber" defaultValue={v("sssc_number")} /></Field><Field label="SSSC expiry"><input name="ssscExpiry" type="date" defaultValue={v("sssc_expiry")} /></Field></>}
      <Field label="Check type"><select name="checkType" defaultValue={s?.check_type ?? (ci ? "PVG" : "DBS")}><option value="DBS">DBS (England)</option><option value="PVG">PVG (Scotland)</option></select></Field><Field label="Certificate or membership number"><input name="checkNumber" defaultValue={v("check_number")} /></Field><Field label="Check date"><input name="checkDate" type="date" defaultValue={v("check_date")} /></Field></div></fieldset>
  </ActionForm>;
}
export function AddStaff(p: { homeId: string; ci: boolean; units: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false), router = useRouter();
  return <><button className="btn" onClick={() => setOpen(true)}>Add staff member</button><Modal wide title="Add staff member" open={open} onClose={() => setOpen(false)}><StaffForm {...p} onDone={(id) => router.push(`/h/${p.homeId}/staff/${id}`)} /></Modal></>;
}
