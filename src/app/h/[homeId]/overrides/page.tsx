import { homePage } from "@/server/page";
import { openOverrides } from "@/server/queries";
import { CloseOverride } from "@/components/evidence-forms";
import { fmtDate, fmtStamp, ukToday } from "@/domain/time";
import { REASON_CODES, RULE_LABEL, type ReasonCode, type RuleCode } from "@/domain/types";

export const metadata = { title: "Overrides" };
export default async function Page({ params }: { params: Promise<{ homeId: string }> }) {
  const { home, d, canEdit } = await homePage(params), rows = await openOverrides(d, home.id), today = ukToday(), open = rows.filter((r) => !r.closed_at);
  return <><div className="head"><div><h1>Overrides</h1><p>Every signed exception, with its reason and mitigation. {open.length} waiting for follow-up. Entries can&apos;t be edited or deleted.</p></div></div>
    <section className="panel">{rows.length ? <div className="scroll"><table><thead><tr><th>Warning</th><th>Reason and mitigation</th><th>Signed</th><th>Follow-up</th></tr></thead><tbody>{rows.slice(0, 200).map((o) => <tr key={o.id}><td style={{ minWidth: 220 }}><span className={`tag ${o.severity}`}>{o.severity === "red" ? "Red" : "Amber"}</span> <b>{RULE_LABEL[o.rule as RuleCode]}</b><br />{o.finding}<br /><small>Week of {fmtDate(o.week_start)}</small></td><td style={{ minWidth: 240 }}><b>{REASON_CODES[o.reason_code as ReasonCode]}</b><br />{o.mitigation}</td><td className="nowrap">{o.signed_name}<br /><small>{o.signed_title}<br />{fmtStamp(new Date(o.signed_at))}</small></td>
      <td style={{ minWidth: 190 }}>{o.closed_at ? <><span className="tag green">Closed</span><br /><small>{o.closure_note} {o.closed_name}, {fmtStamp(new Date(o.closed_at))}</small></> : <><span className={`tag ${o.mitigation_due < today ? "red" : "amber"}`}>{o.mitigation_due < today ? "Overdue since" : "Due"} {fmtDate(o.mitigation_due)}</span><br />{canEdit && <CloseOverride homeId={home.id} overrideId={o.id} />}</>}</td></tr>)}</tbody></table></div> : <p className="empty">No overrides have been signed. When a manager overrides a warning on the rota, it appears here.</p>}
    {rows.length > 200 && <p className="muted">Showing the latest 200 of {rows.length}. Audit packs include every override in their period.</p>}</section></>;
}
