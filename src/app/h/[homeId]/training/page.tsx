import Link from "next/link";
import { homePage } from "@/server/page";
import { supervisionDue } from "@/server/queries";
import { BulkTraining, SupervisionForm } from "@/components/record-forms";
import { daysBetween, fmtDate, ukToday } from "@/domain/time";
import { ROLE_LABEL, type Role } from "@/domain/types";

export const metadata = { title: "Training & supervision" };
export default async function Page({ params, searchParams }: { params: Promise<{ homeId: string }>; searchParams: Promise<{ view?: string }> }) {
  const { home, d, canEdit, user } = await homePage(params), sup = (await searchParams).view === "supervision", today = ukToday(), base = `/h/${home.id}`;
  const courses = await d.q("select id,code,name,roles,validity_months from courses where home_id=$1 and not archived order by sort", [home.id]);
  const staff = await d.q("select id,first_name||' '||last_name \"name\",role from staff where home_id=$1 and (leave_date is null or leave_date>=$2) order by last_name,first_name", [home.id, today]);
  const latest = await d.q("select t.staff_id,t.course_id,max(t.expires_on) expires from training_records t join staff s on s.id=t.staff_id where s.home_id=$1 group by 1,2", [home.id]);
  const exp = new Map(latest.map((x) => [`${x.staff_id}|${x.course_id}`, x.expires as string]));
  const due = sup ? await supervisionDue(d, home.id, today) : [];
  const need = staff.flatMap((s) => courses.filter((c) => c.roles.includes(s.role)).map((c) => exp.get(`${s.id}|${c.id}`))), ok = need.filter((e) => e && e >= today).length;
  return <><div className="head"><div><h1>Training & supervision</h1><p>{home.jurisdiction === "cqc" ? "Evidence for CQC Regulation 18(2)(a)." : "Evidence for section 8 of the Health and Care (Staffing) (Scotland) Act 2019."} {need.length > 0 && `${ok} of ${need.length} required training records are current.`}</p></div>{canEdit && !sup && staff.length > 0 && <BulkTraining homeId={home.id} courses={courses} staff={staff as any} />}</div>
    <nav className="tabs" aria-label="View"><Link href={`${base}/training`} aria-current={!sup ? "page" : undefined}>Training matrix</Link><Link href={`${base}/training?view=supervision`} aria-current={sup ? "page" : undefined}>Supervision & appraisal</Link></nav>
    <section className="panel">{!staff.length ? <p className="empty">Add staff to see their training here.</p> : !sup ? <><div className="legend" style={{ marginBottom: ".6rem" }}><span><i style={{ background: "var(--red-soft)", border: "1px solid var(--red)" }} />Lapsed or missing</span><span><i style={{ background: "var(--amber-soft)", border: "1px solid var(--amber)" }} />Expires within 60 days</span></div>
      <div className="scroll"><table className="matrix"><thead><tr><th>Name</th>{courses.map((c) => <th key={c.id}>{c.name}</th>)}</tr></thead><tbody>{staff.map((s) => <tr key={s.id}><td><Link href={`${base}/staff/${s.id}`}>{s.name}</Link><br /><small>{ROLE_LABEL[s.role as Role]}</small></td>{courses.map((c) => { if (!c.roles.includes(s.role)) return <td key={c.id} className="na">Not needed</td>; const e = exp.get(`${s.id}|${c.id}`), n = e ? daysBetween(today, e) : -1; return <td key={c.id} className={n < 0 ? "bad" : n <= 60 ? "soon" : ""}><span className="cellv">{e ? fmtDate(e) : "Missing"}</span></td>; })}</tr>)}</tbody></table></div></>
      : <div className="scroll"><table><thead><tr><th>Name</th><th>Type</th><th>Last held</th><th>Due</th><th>Status</th><th /></tr></thead><tbody>{due.sort((a, b) => a.due.localeCompare(b.due)).map((r) => <tr key={r.staffId + r.kind}><td><Link href={`${base}/staff/${r.staffId}`}>{r.name}</Link></td><td>{r.kind === "supervision" ? "Supervision" : "Appraisal"}</td><td>{r.heldOn ? fmtDate(r.heldOn) : "Never recorded"}</td><td className="nowrap">{fmtDate(r.due)}</td><td>{r.overdueDays ? <span className="tag red">{r.overdueDays} days overdue</span> : daysBetween(today, r.due) <= 14 ? <span className="tag amber">Due soon</span> : <span className="tag green">Up to date</span>}</td><td>{canEdit && <SupervisionForm homeId={home.id} staffId={r.staffId} today={today} supervisor={user.name} />}</td></tr>)}</tbody></table></div>}
    </section></>;
}
