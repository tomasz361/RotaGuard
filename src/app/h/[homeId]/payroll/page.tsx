import { homePage } from "@/server/page";
import { payrollPreview } from "@/server/evidence";
import { ClosePeriod } from "@/components/setup-forms";
import { addDays, addMonths, daysBetween, fmtDate, fmtStamp, hours, isDate, ukToday } from "@/domain/time";
import { PAY_LABEL, PAY_TYPES } from "@/domain/payroll";

export const metadata = { title: "Payroll" };
export default async function Page({ params, searchParams }: { params: Promise<{ homeId: string }>; searchParams: Promise<{ from?: string; to?: string }> }) {
  const { home, d, canEdit } = await homePage(params), q = await searchParams, today = ukToday();
  const closed = await d.q("select id,from_date,to_date,closed_name,closed_at from pay_periods where home_id=$1 order by from_date desc", [home.id]);
  const next = closed[0] ? addDays(closed[0].to_date, 1) : addMonths(`${today.slice(0, 8)}01`, -1);
  const from = q.from && isDate(q.from) ? q.from : next, to = q.to && isDate(q.to) ? q.to : addDays(addMonths(from, 1), -1);
  const bad = to < from || daysBetween(from, to) > 34, p = bad ? null : await payrollPreview(d, home.id, from, to);
  const clash = closed.find((c) => c.from_date <= to && c.to_date >= from);
  const blocked = bad ? "Choose a period of up to 35 days." : clash ? "These dates overlap a closed pay period. Its exports are below." : p!.unsigned ? `${p!.unsigned} ${p!.unsigned === 1 ? "shift needs" : "shifts need"} signing off in Planned vs actual before you can close this period.` : p!.unreviewed ? `${p!.unreviewed} ${p!.unreviewed === 1 ? "clock-in needs" : "clock-ins need"} checking in Planned vs actual before you can close this period.` : to >= today ? "You can close this period the day after it ends." : !p!.lines.length ? "There are no signed hours in this period." : null;
  return <><div className="head"><div><h1>Payroll</h1><p>Hours come from signed shifts only. Close the period to fix them, then export for Sage 50, BrightPay or Xero.</p></div><form className="row"><input type="date" name="from" aria-label="From" defaultValue={from} style={{ width: "auto" }} /><span>to</span><input type="date" name="to" aria-label="To" defaultValue={to} style={{ width: "auto" }} /><button className="btn ghost">Show</button></form></div>
    <section className="panel"><h2>{fmtDate(from)} to {fmtDate(to)}</h2>{p && p.lines.length > 0 ? <div className="scroll"><table><thead><tr><th>Employee</th>{PAY_TYPES.map((t) => <th key={t} className="num">{PAY_LABEL[t]}</th>)}<th className="num">Sickness</th></tr></thead><tbody>{p.lines.map((l) => <tr key={l.staff.id}><td>{l.staff.firstName} {l.staff.lastName} <small>{l.staff.employeeNo}</small></td>{PAY_TYPES.map((t) => <td key={t} className="num">{hours(l.minutes[t], 2)}</td>)}<td className="num">{hours(l.sicknessMinutes, 2)}</td></tr>)}</tbody><tfoot><tr><td>Total</td>{PAY_TYPES.map((t) => <td key={t} className="num">{hours(p.lines.reduce((n, l) => n + l.minutes[t], 0), 2)}</td>)}<td className="num">{hours(p.lines.reduce((n, l) => n + l.sicknessMinutes, 0), 2)}</td></tr></tfoot></table></div> : <p className="empty">No signed hours to show.</p>}
      <p style={{ marginTop: ".75rem" }}><small>Night and weekend hours are also counted in regular or overtime hours: the enhancement is paid on top.</small></p>{canEdit && <ClosePeriod homeId={home.id} from={from} to={to} blocked={blocked} />}</section>
    <section className="panel"><h2>Closed periods</h2>{closed.length ? <ul className="list">{closed.map((c) => <li key={c.id}><span><b>{fmtDate(c.from_date)} to {fmtDate(c.to_date)}</b><br /><small>Closed {fmtStamp(new Date(c.closed_at))} by {c.closed_name}</small></span><span className="row">{[["sage", "Sage 50"], ["brightpay", "BrightPay"], ["xero", "Xero"]].map(([k, v]) => <a key={k} className="btn ghost small" href={`/api/export/${home.id}/payroll/${c.id}/${k}`}>{v}</a>)}</span></li>)}</ul> : <p className="empty">Close a period to create its exports.</p>}
      <p><small>Xero UK has no built-in timesheet import, so its file is laid out for a connector app that loads timesheet lines. Check the first import of any file with your payroll provider.</small></p></section></>;
}
