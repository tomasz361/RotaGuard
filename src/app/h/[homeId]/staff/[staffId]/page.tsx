import { notFound } from "next/navigation";
import Link from "next/link";
import { homePage } from "@/server/page";
import { fmtDate, fmtStamp, hours, ukToday } from "@/domain/time";
import { ROLE_LABEL, type Role } from "@/domain/types";
import { ConfirmButton } from "@/components/ui";
import { StaffForm } from "@/components/staff-form";
import { Avatar } from "@/components/icons";
import { DecideLeave, EditTraining, LeaveForm, PinForm, SupervisionForm, TrainingForm, UploadForm } from "@/components/record-forms";

const DOC = { nmc: "NMC registration", sssc: "SSSC registration", check: "DBS/PVG", training: "Training certificate", wtd: "48-hour opt-out", other: "Other" };
export default async function Page({ params }: { params: Promise<{ homeId: string; staffId: string }> }) {
  const { home, d, canEdit, user } = await homePage(params), { staffId } = await params, today = ukToday();
  const [s] = /^[0-9a-f-]{36}$/i.test(staffId) ? await d.q("select * from staff where id=$1 and home_id=$2", [staffId, home.id]) : [];
  if (!s) notFound();
  const units = await d.q("select id,name from units where home_id=$1 and not archived order by sort", [home.id]);
  const docs = await d.q("select * from documents where staff_id=$1 order by uploaded_at desc", [s.id]);
  const courses = await d.q("select id,name,code,roles,validity_months from courses where home_id=$1 and not archived order by sort", [home.id]);
  const training = await d.q("select t.*,c.name,c.id cid from training_records t join courses c on c.id=t.course_id where t.staff_id=$1 order by c.sort,t.expires_on desc", [s.id]);
  const sups = await d.q("select * from supervisions where staff_id=$1 order by held_on desc", [s.id]), leave = await d.q("select * from staff_leave where staff_id=$1 order by from_date desc", [s.id]);
  const name = `${s.first_name} ${s.last_name}`, ids = { homeId: home.id, staffId: s.id };
  return <><div className="head"><div className="who"><Avatar big name={name} role={s.role} /><div><h1>{name}</h1><p>{ROLE_LABEL[s.role as Role]}, employee {s.employee_no}. Started {fmtDate(s.start_date)}{s.leave_date ? `, leaving date ${fmtDate(s.leave_date)}` : ""}.</p></div></div><div className="row"><Link className="btn ghost" href={`/h/${home.id}/staff`}>All staff</Link>{canEdit && <ConfirmButton className="btn ghost" label="Delete record" question={`Delete ${name}'s record, training and documents list? Staff who appear on a rota can't be deleted.`} action="deleteStaff" body={ids} />}</div></div>
    <div className="cols" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,430px),1fr))" }}>
      <section className="panel"><h2>Details and credentials</h2>{canEdit ? <StaffForm homeId={home.id} ci={home.jurisdiction === "ci"} units={units} s={s} /> : <p>{s.nmc_pin ? `NMC ${s.nmc_pin}, expires ${fmtDate(s.nmc_expiry)}. ` : ""}{s.sssc_number ? `SSSC ${s.sssc_number}, expires ${fmtDate(s.sssc_expiry)}. ` : ""}{s.check_type} check {fmtDate(s.check_date)}.</p>}</section>
      <div>
        <section className="panel"><h2>Training</h2><div className="scroll"><table><thead><tr><th>Course</th><th>Completed</th><th>Expires</th><th /></tr></thead><tbody>
          {courses.filter((c) => c.roles.includes(s.role)).map((c) => { const r = training.find((t) => t.cid === c.id), bad = !r || r.expires_on < today; return <tr key={c.id}><td>{c.name}</td><td className="nowrap">{r ? fmtDate(r.completed_on) : "Not completed"}</td><td><span className={`tag ${bad ? "red" : "green"}`}>{r ? fmtDate(r.expires_on) : "Missing"}</span></td><td>{canEdit && r && <span className="acts"><EditTraining homeId={home.id} record={{ id: r.id, name: c.name, completed_on: r.completed_on, provider: r.provider }} /><ConfirmButton className="link" label="Remove" question={`Remove the ${c.name} record completed on ${fmtDate(r.completed_on)}? Past published rotas keep their own copy.`} action="deleteTraining" body={{ homeId: home.id, recordId: r.id }} ok="Training record removed." /></span>}</td></tr>; })}
        </tbody></table></div>{canEdit && <TrainingForm {...ids} courses={courses.filter((c) => c.roles.includes(s.role))} />}</section>
        <section className="panel"><h2>Documents</h2>{docs.length ? <ul className="list">{docs.map((x) => <li key={x.id}><span><a href={`/api/files/${x.id}`} target="_blank" rel="noreferrer">{x.filename}</a><br /><small>{DOC[x.kind as keyof typeof DOC]}, {Math.max(1, Math.round(x.size_bytes / 1024))} KB, added {fmtStamp(new Date(x.uploaded_at))} by {x.uploaded_by}</small></span>{canEdit && <ConfirmButton className="link" label="Remove" question={`Remove ${x.filename}? The file is deleted and can't be recovered.`} action="deleteDocument" body={{ homeId: home.id, documentId: x.id }} ok="Document removed." />}</li>)}</ul> : <p className="empty">No certificates uploaded yet.</p>}{canEdit && <UploadForm {...ids} />}</section>
        <section className="panel"><h2>Supervision and appraisal</h2>{sups.length ? <ul className="list">{sups.map((x) => <li key={x.id}><span><b>{x.kind === "supervision" ? "Supervision" : "Appraisal"}</b>, {fmtDate(x.held_on)} with {x.supervisor}{x.notes && <><br /><small>{x.notes}</small></>}</span><span className="right"><small>Next {fmtDate(x.next_due)}</small>{canEdit && <span className="acts"><SupervisionForm {...ids} today={today} supervisor={user.name} m={{ id: x.id, kind: x.kind, held_on: x.held_on, next_due: x.next_due, supervisor: x.supervisor, notes: x.notes }} /><ConfirmButton className="link" label="Remove" question={`Remove the ${x.kind} held on ${fmtDate(x.held_on)}? Rotas already published keep what they recorded.`} action="deleteSupervision" body={{ homeId: home.id, supervisionId: x.id }} ok="Meeting removed." /></span>}</span></li>)}</ul> : <p className="empty">None recorded yet.</p>}{canEdit && <SupervisionForm {...ids} today={today} supervisor={user.name} />}</section>
        <section className="panel"><h2>Leave</h2>{leave.length ? <ul className="list">{leave.map((x) => <li key={x.id}><span>{fmtDate(x.from_date)} to {fmtDate(x.to_date)}<br /><small>{x.kind[0].toUpperCase() + x.kind.slice(1)}, {hours(x.minutes)}h{x.status === "pending" ? "" : `, ${x.status} by ${x.decided_by}`}</small></span>{canEdit && x.status === "pending" ? <DecideLeave homeId={home.id} leaveId={x.id} /> : canEdit && <ConfirmButton className="link" label="Remove" question="Remove this leave?" action="deleteLeave" body={{ homeId: home.id, leaveId: x.id }} ok="Leave removed." />}</li>)}</ul> : <p className="empty">No leave recorded.</p>}{canEdit && <LeaveForm {...ids} />}</section>
        {canEdit && <section className="panel"><h2>Clock-in PIN</h2><PinForm {...ids} set={!!s.pin_hash} /></section>}
      </div>
    </div></>;
}
