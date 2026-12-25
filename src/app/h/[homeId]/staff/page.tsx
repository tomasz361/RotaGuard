import Link from "next/link";
import { homePage } from "@/server/page";
import { expiries } from "@/server/queries";
import { Avatar } from "@/components/icons";
import { DecideLeave } from "@/components/record-forms";
import { AddStaff } from "@/components/staff-form";
import { fmtDate, hours, ukToday } from "@/domain/time";
import { ROLE_LABEL, type Role } from "@/domain/types";

export const metadata = { title: "Staff" };
export default async function Page({ params, searchParams }: { params: Promise<{ homeId: string }>; searchParams: Promise<{ q?: string; role?: string; unit?: string; show?: string }> }) {
  const { home, d, canEdit } = await homePage(params), q = await searchParams, today = ukToday(), ci = home.jurisdiction === "ci";
  const units = await d.q("select id,name from units where home_id=$1 and not archived order by sort", [home.id]);
  const rows = await d.q(`select s.*,u.name unit from staff s left join units u on u.id=s.unit_id where s.home_id=$1 and ($2='' or s.first_name||' '||s.last_name||' '||s.employee_no ilike '%'||$2||'%') and ($3='' or s.role=$3) and ($4='' or s.unit_id::text=$4)
    and (($5::boolean and s.leave_date<$6::date) or (not $5::boolean and (s.leave_date is null or s.leave_date>=$6::date))) order by array_position(array['manager','registered_nurse','senior_carer','care_assistant','ancillary'],s.role),s.last_name,s.first_name`, [home.id, q.q ?? "", q.role ?? "", q.unit ?? "", q.show === "leavers", today]);
  const problems = Map.groupBy(await expiries(d, home, today, 30), (e) => e.staffId);
  const waiting = await d.q("select l.*,s.first_name||' '||s.last_name \"name\" from staff_leave l join staff s on s.id=l.staff_id where s.home_id=$1 and l.status='pending' order by l.from_date", [home.id]);
  return <><div className="head"><div><h1>Staff</h1><p>{rows.length} {q.show === "leavers" ? "leavers" : "current staff"} shown.</p></div>{canEdit && <AddStaff homeId={home.id} ci={ci} units={units} />}</div>
    {waiting.length > 0 && <section className="panel"><h2>Leave waiting for approval</h2><ul className="list">{waiting.map((l) => <li key={l.id}><span><Link href={`/h/${home.id}/staff/${l.staff_id}`}>{l.name}</Link><br /><small>{fmtDate(l.from_date)} to {fmtDate(l.to_date)}, {hours(l.minutes)}h</small></span>{canEdit && <DecideLeave homeId={home.id} leaveId={l.id} />}</li>)}</ul></section>}
    <section className="panel"><form className="row" style={{ marginBottom: "1rem" }}><input name="q" type="search" placeholder="Name or employee number" aria-label="Search staff" defaultValue={q.q} style={{ maxWidth: 260 }} /><select name="role" aria-label="Role" defaultValue={q.role} style={{ maxWidth: 190 }}><option value="">All roles</option>{Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select><select name="unit" aria-label="Unit" defaultValue={q.unit} style={{ maxWidth: 170 }}><option value="">All units</option>{units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select><select name="show" aria-label="Status" defaultValue={q.show} style={{ maxWidth: 160 }}><option value="">Current staff</option><option value="leavers">Leavers</option></select><button className="btn ghost">Filter</button></form>
      {rows.length ? <div className="scroll"><table><thead><tr><th>Name</th><th>Role</th><th>Unit</th><th className="num">Contract</th><th>{ci ? "NMC / SSSC" : "NMC PIN"}</th><th>{ci ? "PVG" : "DBS"} check</th><th>48h opt-out</th><th>Status</th></tr></thead><tbody>
        {rows.map((s) => { const p = problems.get(s.id) ?? [], bad = p.filter((x) => x.days === null || x.days < 0).length; return <tr key={s.id}><td><div className="person-cell"><Avatar name={`${s.first_name} ${s.last_name}`} role={s.role} /><span><Link href={`/h/${home.id}/staff/${s.id}`}>{s.first_name} {s.last_name}</Link><br /><small>{s.employee_no}</small></span></div></td><td>{ROLE_LABEL[s.role as Role]}{s.employment_type === "bank" && <><br /><small>Bank</small></>}</td><td>{s.unit ?? "Any"}</td><td className="num">{s.employment_type === "bank" ? "None" : `${hours(s.contracted_minutes)}h`}</td>
          <td className="nowrap">{s.nmc_pin ?? s.sssc_number ?? <span className="muted">Not needed</span>}{(s.nmc_expiry ?? s.sssc_expiry) && <><br /><small>to {fmtDate(s.nmc_expiry ?? s.sssc_expiry)}</small></>}</td><td className="nowrap">{fmtDate(s.check_date)}</td><td>{s.wtd_opt_out ? "Signed" : "No"}</td><td>{bad ? <span className="tag red">{bad} lapsed or missing</span> : p.length ? <span className="tag amber">{p.length} expiring</span> : <span className="tag green">Up to date</span>}</td></tr>; })}
      </tbody></table></div> : <p className="empty">{q.q || q.role || q.unit ? "No staff match these filters." : "No staff yet. Add your first staff member to start building a rota."}</p>}
    </section></>;
}
