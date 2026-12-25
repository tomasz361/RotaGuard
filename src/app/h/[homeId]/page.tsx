import Link from "next/link";
import { homePage } from "@/server/page";
import { dashboard } from "@/server/queries";
import { Icon } from "@/components/icons";
import { fmtDate, fmtDay, hours } from "@/domain/time";
import { JURISDICTION_LABEL, KIND_LABEL, RULE_LABEL, type RuleCode } from "@/domain/types";

export const metadata = { title: "Command centre" };
const STATE = { red: "Act now", amber: "Needs attention", green: "On track" };
export default async function Page({ params }: { params: Promise<{ homeId: string }> }) {
  const { home, d } = await homePage(params);
  const x = await dashboard(d, home), base = `/h/${home.id}`;
  const lapsed = x.expiries.filter((e) => e.days === null || e.days < 0), within = (a: number, b: number) => x.expiries.filter((e) => e.days !== null && e.days >= a && e.days <= b).length;
  const late = x.overrides.filter((o) => o.mitigation_due < x.today);
  const lights: { href: string; tone: keyof typeof STATE; n: number; label: string; sub: string }[] = [
    { href: "/rota", tone: x.shiftGaps.tone, n: x.shiftGaps.open, label: "Open shift gaps", sub: x.shiftGaps.note },
    { href: "/training", tone: lapsed.length ? "red" : within(0, 30) ? "amber" : "green", n: lapsed.length, label: "Lapsed or missing", sub: `${within(0, 30)} more expire within 30 days` },
    { href: "/training?view=supervision", tone: x.supervisions.some((s) => s.overdueDays > 28) ? "red" : x.supervisions.length ? "amber" : "green", n: x.supervisions.length, label: "Overdue supervisions", sub: x.supervisions.length ? `Longest ${Math.max(...x.supervisions.map((s) => s.overdueDays))} days` : "All up to date" },
    { href: "/overrides", tone: late.length ? "red" : x.overrides.length ? "amber" : "green", n: x.overrides.length, label: "Unmitigated overrides", sub: late.length ? `${late.length} past their follow-up date` : "None past their follow-up date" },
    { href: "/reconcile", tone: x.unsigned > 60 ? "red" : x.unsigned || x.clockIssues ? "amber" : "green", n: x.unsigned, label: "Shifts to sign off", sub: x.clockIssues ? `${x.clockIssues} ${x.clockIssues === 1 ? "clock-in" : "clock-ins"} to check` : `${x.clockedIn} staff clocked in now` },
  ];
  const max = Math.max(1, ...x.variance.map((v) => v.bank + v.agency));
  return <>
    <div className="head"><div><h1>{home.name}</h1><p>{home.care_type === "nursing" ? "Nursing" : "Residential"} home, {home.bed_count} beds, {JURISDICTION_LABEL[home.jurisdiction]}. {fmtDay(x.today)}.</p></div>
      <div className="row"><Link className="btn ghost" href={`${base}/audit`}><Icon name="folder" />Audit pack</Link><Link className="btn" href={`${base}/rota`}><Icon name="calendar" />Open rota</Link></div></div>
    <section className="lights" aria-label="Compliance status">{lights.map((l) => <Link key={l.label} href={base + l.href} className={`light ${l.tone}`}><span className="state"><i />{STATE[l.tone]}</span><b>{l.n}</b><span className="what">{l.label}</span><small>{l.sub}</small></Link>)}</section>
    <section className="panel"><h2>Next four weeks</h2><div className="scroll"><table><thead><tr><th>Week beginning</th><th>Rota</th><th style={{ width: "19%" }}>Care places filled</th><th>First gaps to fill</th><th className="num">Other warnings</th></tr></thead><tbody>
      {x.weeks.map((w, i) => { const pct = w.needed ? Math.floor((w.filled / w.needed) * 100) : 0; return <tr key={w.week}><td className="nowrap"><Link href={`${base}/rota?week=${w.week}`}>{fmtDate(w.week)}</Link></td>
        <td>{!w.started ? <span className={`tag ${i === 0 ? "red" : i === 1 ? "amber" : ""}`}>Not started</span> : w.status === "published" ? <span className="tag green">Published v{w.version}</span> : w.status === "changed" ? <span className="tag amber">Changed since v{w.version}</span> : <span className="tag amber">Draft</span>}</td>
        <td>{w.started || i === 0 ? <><div className={`meter ${w.openShifts ? (i === 0 ? "red" : "amber") : ""}`} aria-hidden="true"><i style={{ width: `${pct}%` }} /></div><small>{w.filled} of {w.needed}</small></> : <small>None planned</small>}</td>
        <td>{w.started ? (w.gaps.length ? w.gaps.slice(0, 3).map((g) => `${g.unit} ${fmtDay(g.date)} ${KIND_LABEL[g.kind].toLowerCase()} (${g.assigned} of ${g.required})`).join("; ") + (w.gaps.length > 3 ? `; and ${w.gaps.length - 3} more` : "") : "Every shift is filled") : i < 2 ? <Link href={`${base}/rota?week=${w.week}`}>Start this rota</Link> : ""}</td>
        <td className="num">{w.started ? w.findings.length : ""}</td></tr>; })}
    </tbody></table></div></section>
    <div className="cols">
      <section className="panel"><h2>Registrations, checks and training</h2>
        <div className="windows"><div className={lapsed.length ? "red" : ""}><b>{lapsed.length}</b>Lapsed</div><div className={within(0, 30) ? "amber" : ""}><b>{within(0, 30)}</b>30 days</div><div><b>{within(31, 60)}</b>31 to 60</div><div><b>{within(61, 90)}</b>61 to 90</div></div>
        {x.expiries.length ? <ul className="list">{x.expiries.slice(0, 6).map((e) => <li key={e.staffId + e.what}><span><Link href={`${base}/staff/${e.staffId}`}>{e.name}</Link><br /><small>{e.what}</small></span><span className={`tag ${e.days === null || e.days < 0 ? "red" : e.days <= 30 ? "amber" : ""}`}>{e.days === null ? "Missing" : e.days < 0 ? `${-e.days} days overdue` : `${e.days} days left`}</span></li>)}</ul> : <p className="empty">Nothing expires in the next 90 days.</p>}
      </section>
      <section className="panel"><h2>Overrides waiting for follow-up</h2>
        {x.overrides.length ? <ul className="list">{x.overrides.slice(0, 5).map((o) => <li key={o.id}><span><b>{RULE_LABEL[o.rule as RuleCode]}</b><br /><small>{o.finding}</small></span><span className={`tag ${o.mitigation_due < x.today ? "red" : "amber"}`}>Due {fmtDay(o.mitigation_due)}</span></li>)}</ul> : <p className="empty">No override is waiting for follow-up.</p>}
        {x.overrides.length > 0 && <Link href={`${base}/overrides`}>Review overrides</Link>}
      </section>
      <section className="panel"><h2>Bank and agency hours, last 12 weeks</h2>
        {x.variance.length ? <><div className="bars" role="img" aria-label={x.variance.map((v) => `${fmtDate(v.week)}: bank ${hours(v.bank)} hours, agency ${hours(v.agency)} hours`).join(". ")}>{x.variance.map((v) => <div className="bar" key={v.week} title={`${fmtDate(v.week)}: bank ${hours(v.bank)}h, agency ${hours(v.agency)}h`}><div className="stack"><div style={{ height: (v.bank / max) * 140, background: "var(--bank)" }} /><div style={{ height: (v.agency / max) * 140, background: "var(--agency)" }} /></div><small>{hours(v.bank + v.agency, 0)}</small></div>)}</div>
          <div className="legend" style={{ marginTop: ".7rem" }}><span><i style={{ background: "var(--bank)" }} />Bank</span><span><i style={{ background: "var(--agency)" }} />Agency</span><span>{fmtDate(x.variance[0].week)} to {fmtDate(x.variance[x.variance.length - 1].week)}</span></div></> : <p className="empty">This fills in once weeks have been published and signed off.</p>}
      </section>
    </div>
  </>;
}
