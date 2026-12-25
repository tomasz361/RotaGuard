import { homePage } from "@/server/page";
import { AcuityUnit, RatesForm } from "@/components/setup-forms";
import type { RateTable } from "@/domain/acuity";
import { fmtDate, ukToday } from "@/domain/time";

export const metadata = { title: "Resident acuity" };
export default async function Page({ params }: { params: Promise<{ homeId: string }> }) {
  const { home, d, canEdit } = await homePage(params), today = ukToday();
  const units = await d.q("select id,name,beds from units where home_id=$1 and not archived order by sort", [home.id]);
  const hist = await d.q("select a.*,u.name unit from acuity_assessments a join units u on u.id=a.unit_id where u.home_id=$1 order by a.effective_from desc,a.id desc", [home.id]);
  const rules = await d.q("select r.* from staffing_rules r join units u on u.id=r.unit_id where u.home_id=$1", [home.id]);
  const std = await d.q("select kind,((end_min-start_min+1440)%1440)-break_min m from shift_templates where home_id=$1 and is_standard and not archived", [home.id]);
  const [rate] = await d.q("select * from acuity_rates where home_id=$1 and effective_from<=$2 order by effective_from desc,id desc limit 1", [home.id, today]);
  const shift = Object.fromEntries([["early", 420], ["late", 420], ["night", 570], ...std.map((s) => [s.kind, Number(s.m)])]);
  return <><div className="head"><div><h1>Resident acuity</h1><p>Enter how many residents are in each dependency band. RotaGuard turns that into care hours and a minimum headcount for every shift, from the date you choose.</p></div></div>
    <div className="cols">{units.map((u) => { const a = hist.find((h) => h.unit_id === u.id && h.effective_from <= today); return <section className="panel" key={u.id}><h2>{u.name}</h2><AcuityUnit homeId={home.id} unit={u as any} today={today} canEdit={canEdit} rates={rate.rates as RateTable} shift={shift} current={a ? { low: a.low, medium: a.medium, high: a.high, one_to_one: a.one_to_one } : null} since={a?.effective_from ?? null} mins={Object.fromEntries(rules.filter((r) => r.unit_id === u.id).map((r) => [r.kind, r.min_staff]))} /></section>; })}</div>
    <section className="panel"><h2>Care minutes per resident, per shift</h2><p className="muted" style={{ maxWidth: "75ch" }}>The starting figures are examples, not a regulator&apos;s ratio: neither CQC nor the Care Inspectorate publishes one. Replace them with figures from your own dependency tool before relying on the results.</p><RatesForm homeId={home.id} rates={rate.rates as RateTable} today={today} canEdit={canEdit} since={rate.effective_from} /></section>
    <section className="panel"><h2>Assessment history</h2>{hist.length ? <div className="scroll"><table><thead><tr><th>From</th><th>Unit</th><th className="num">Low</th><th className="num">Medium</th><th className="num">High</th><th className="num">1-to-1</th><th>Recorded by</th></tr></thead><tbody>{hist.slice(0, 30).map((h) => <tr key={h.id}><td>{fmtDate(h.effective_from)}</td><td>{h.unit}</td><td className="num">{h.low}</td><td className="num">{h.medium}</td><td className="num">{h.high}</td><td className="num">{h.one_to_one}</td><td>{h.recorded_by}</td></tr>)}</tbody></table></div> : <p className="empty">No assessments yet. Until you add one, only the minimum staffing numbers apply.</p>}</section></>;
}
