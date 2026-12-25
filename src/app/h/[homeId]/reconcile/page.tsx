import Link from "next/link";
import { homePage } from "@/server/page";
import { clockIssues, PUBLISHED, variance } from "@/server/evidence";
import { Reconcile, type RecRow } from "@/components/evidence-forms";
import { ClockReview, VoidExtra } from "@/components/clock-review";
import { Icon } from "@/components/icons";
import { addDays, fmtDate, fmtDay, fmtStamp, fmtTime, hours, isDate, mondayOf, ukToday } from "@/domain/time";
import { KIND_LABEL, ROLE_LABEL, type Role, type ShiftKind } from "@/domain/types";

export const metadata = { title: "Planned vs actual" };
export default async function Page({ params, searchParams }: { params: Promise<{ homeId: string }>; searchParams: Promise<{ date?: string }> }) {
  const { home, d, canEdit } = await homePage(params), now = new Date(), today = ukToday(now), q = (await searchParams).date, base = `/h/${home.id}/reconcile`;
  const waiting = await d.q(`select p.shift_date,count(*) n from (${PUBLISHED} and ss.end_at<$2) p where not exists (select 1 from signoffs s where s.shift_id=p.shift_id) group by 1 order by 1`, [home.id, now]);
  const date = q && isDate(q) ? q : waiting[0]?.shift_date ?? addDays(today, -1);
  const rows = await d.q(`select p.*,so.outcome,so.actual_start,so.actual_end,so.paid_minutes actual_minutes,so.cover_type,so.cover_name,so.cover_agency,so.cover_minutes,so.signed_name,so.signed_at,so.revision,so.note,a.clock_in,a.clock_out
    from (${PUBLISHED} and ss.shift_date=$2) p left join latest_signoffs so on so.shift_id=p.shift_id left join attendance a on a.shift_id=p.shift_id and a.staff_id=p.staff_id
    order by p.start_at,p.unit_name,p.person_role,p.person_name`, [home.id, date]);
  const staff = await d.q("select id,first_name||' '||last_name||case when employment_type='bank' then ' (bank)' else '' end \"name\" from staff where home_id=$1 and (leave_date is null or leave_date>=$2) and role<>'ancillary' order by employment_type,last_name", [home.id, date]);
  const issues = await clockIssues(d, home.id, now), units = await d.q("select id,name from units where home_id=$1 and not archived order by sort", [home.id]);
  const extra = await d.q("select * from active_unplanned where home_id=$1 and shift_date=$2 order by start_at", [home.id, date]);
  const day = (at: Date) => fmtDay(ukToday(at));
  const v = await variance(d, home.id, addDays(mondayOf(today), -84), mondayOf(today));
  const t = (x: any) => (x ? fmtTime(new Date(x)) : null);
  const list: RecRow[] = rows.map((r) => ({ id: r.shift_id, person: r.person_name + (r.agency_name ? ` (${r.agency_name})` : ""), staffId: r.staff_id, role: ROLE_LABEL[r.person_role as Role], unit: r.unit_name, kind: KIND_LABEL[r.kind as ShiftKind], planned: `${t(r.start_at)} to ${t(r.end_at)}`, start: t(r.start_at)!, end: t(r.end_at)!, brk: r.break_min, minutes: r.paid_minutes, ended: new Date(r.end_at) <= now, clockIn: t(r.clock_in), clockOut: t(r.clock_out),
    outcome: r.outcome, actual: r.outcome === "worked" ? `${t(r.actual_start)} to ${t(r.actual_end)}, ${hours(r.actual_minutes)}h` : "", signedBy: r.signed_name ? `${r.signed_name}, ${fmtStamp(new Date(r.signed_at))}` : "", revision: r.revision ?? 0, note: r.note ?? "", cover: r.cover_type && r.cover_type !== "none" ? `${r.cover_name}${r.cover_agency ? ` from ${r.cover_agency}` : ""}, ${hours(r.cover_minutes)}h` : "" }));
  return <><div className="head"><div><h1>Planned vs actual</h1><p>Sign off what really happened on each published shift. Signed hours feed payroll, the 17-week average and the audit pack.</p></div>
    <form className="row"><Link className="btn ghost" href={`${base}?date=${addDays(date, -1)}`} aria-label="Previous day"><Icon name="left" /></Link><input type="date" name="date" key={date} defaultValue={date} aria-label="Day" style={{ width: "auto" }} /><button className="btn ghost">Go</button><Link className="btn ghost" href={`${base}?date=${addDays(date, 1)}`} aria-label="Next day"><Icon name="right" /></Link></form></div>
    {waiting.length > 0 && <div className="banner">Waiting for sign-off: {waiting.slice(0, 7).map((w, i) => <span key={w.shift_date}>{i > 0 && ", "}<Link href={`${base}?date=${w.shift_date}`}>{fmtDay(w.shift_date)}</Link> ({Number(w.n)})</span>)}{waiting.length > 7 && ` and ${waiting.length - 7} more days`}</div>}
    {issues.length > 0 && <section className="panel"><h2>Clock-ins to check ({issues.length})</h2><ClockReview homeId={home.id} canEdit={canEdit} units={units as any} issues={issues.map((x) => ({ id: x.id, name: x.name, when: day(x.clockIn), inAt: fmtTime(x.clockIn), outAt: x.clockOut && fmtTime(x.clockOut), linkedDate: x.linkedDate, shifts: x.shifts.map((s) => ({ id: s.id, label: `${s.unit}, ${fmtDay(s.date)}, ${fmtTime(s.start)} to ${fmtTime(s.end)}` })) }))} /></section>}
    <section className="panel">{list.length ? <Reconcile key={date} homeId={home.id} date={date} rows={list} bank={staff as any} canEdit={canEdit} /> : <><h2>{fmtDay(date)}</h2><p className="empty">No published shifts on this day.</p></>}
      {extra.length > 0 && <><h3 style={{ margin: "1.2rem 0 .3rem" }}>Extra hours outside the rota</h3><ul className="list">{extra.map((x) => <li key={x.id}><span><b>{x.person_name}</b>, {x.unit_name}, {t(x.start_at)} to {t(x.end_at)} ({hours(x.paid_minutes)}h paid)<br /><small>{x.note} Signed by {x.signed_name}, {fmtStamp(new Date(x.signed_at))}</small></span>{canEdit && <VoidExtra homeId={home.id} workId={x.id} />}</li>)}</ul></>}</section>
    <section className="panel"><h2>12-week variance trail</h2>{v.length ? <div className="scroll"><table><thead><tr><th>Week beginning</th>{["Planned", "Permanent", "Bank", "Agency", "Sickness", "Did not attend", "Uncovered", "Outside rota"].map((h) => <th key={h} className="num">{h}</th>)}<th className="num">Signed off</th></tr></thead><tbody>{v.map((w) => <tr key={w.week}><td className="nowrap">{fmtDate(w.week)}</td>{[w.planned, w.worked, w.bank, w.agency, w.sickness, w.noShow, w.uncovered, w.unplanned].map((m, i) => <td key={i} className="num">{hours(m)}h</td>)}<td className="num">{w.signed} of {w.shifts}</td></tr>)}</tbody></table></div> : <p className="empty">This builds up as published weeks are signed off.</p>}</section></>;
}
