import Link from "next/link";
import { notFound } from "next/navigation";
import { homePage } from "@/server/page";
import { loadPack } from "@/server/audit";
import { Icon } from "@/components/icons";
import { WriteSummary } from "@/components/evidence-forms";
import { fmtDate, fmtStamp, hours } from "@/domain/time";

export const metadata = { title: "Audit pack" };
export default async function Page({ params }: { params: Promise<{ homeId: string; packId: string }> }) {
  const { home, d } = await homePage(params), { packId } = await params;
  const p = /^[0-9a-f-]{36}$/i.test(packId) ? await loadPack(d, home.id, packId).catch(() => null) : null;
  if (!p) notFound();
  const c = p.content, t = c.totals, url = `/api/export/${home.id}/pack/${p.id}`;
  const rows: [string, string][] = [["Weeks published", `${c.weeks.length} of ${c.weeks.length + c.missingWeeks.length}`], ["Shifts signed off", `${t.signed} of ${t.shifts}`], ["Unit shifts below required staffing", `${t.belowRequired} of ${t.unitShifts}`], ["Unit shifts without a required nurse", String(t.withoutNurse)], ["Unit shifts without a medication-competent senior", String(t.withoutMedSenior)], ["Overrides signed", String(c.overrides.length)], ["Overrides still open", String(c.overrides.filter((o) => !o.closedAt).length)], ["Training records lapsed or missing", String(t.trainingGaps)], ["Agency hours", hours(t.agency)], ["Uncovered hours", hours(t.uncovered)]];
  const lines = p.summary?.body.split("\n").filter((x) => x.trim()) ?? [];
  return <><div className="head"><div><h1>{fmtDate(p.from_week)} to {fmtDate(p.to_week)}</h1><p>Created {fmtStamp(p.generated_at)} by {p.generated_name}. Evidence gathered in {(p.build_ms / 1000).toFixed(1)} seconds.</p></div><div className="row"><Link className="btn ghost" href={`/h/${home.id}/audit`}>All packs</Link><a className="btn ghost" href={`${url}/csv`}><Icon name="download" />Download CSV</a><a className="btn" href={`${url}/pdf`}><Icon name="download" />Download PDF</a></div></div>
    <div className="cols"><section className="panel"><h2>Inspection readiness summary</h2>{p.summary ? <>{lines.map((l, i) => (l.length < 40 && !l.endsWith(".") ? <h3 key={i} style={{ margin: ".9rem 0 .3rem" }}>{l}</h3> : <p key={i}>{l}</p>))}<small>{p.summary.source === "claude" ? `Wording by Claude from totals calculated by RotaGuard (${p.summary.input_tokens} tokens in, ${p.summary.output_tokens} out). No names were shared.` : p.summary.note}</small></> : <><p className="empty">No summary has been written for this pack.</p><WriteSummary homeId={home.id} packId={p.id} /></>}</section>
      <section className="panel"><h2>What the pack shows</h2><table><tbody>{rows.map(([k, v]) => <tr key={k}><td>{k}</td><td className="num strong">{v}</td></tr>)}</tbody></table></section></div>
    <section className="panel"><h2>Publication record</h2><div className="scroll"><table><thead><tr><th>Week beginning</th><th>Version</th><th>Published</th><th>Snapshot hash</th><th>Check</th></tr></thead><tbody>{c.weeks.map((w) => <tr key={w.week}><td className="nowrap">{fmtDate(w.week)}</td><td>{w.version}</td><td>{fmtStamp(new Date(w.publishedAt))}, {w.by}{w.late && <> <span className="tag amber">After the week began</span></>}</td><td><code>{w.sha256.slice(0, 16)}</code></td><td>{w.verified ? <span className="tag green">Verified</span> : <span className="tag red">Doesn&apos;t match</span>}</td></tr>)}</tbody></table></div></section></>;
}
