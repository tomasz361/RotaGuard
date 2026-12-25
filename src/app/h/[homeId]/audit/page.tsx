import Link from "next/link";
import { homePage } from "@/server/page";
import { PackForm } from "@/components/evidence-forms";
import { fmtDate, fmtStamp, ukToday } from "@/domain/time";

export const metadata = { title: "Audit pack" };
export default async function Page({ params }: { params: Promise<{ homeId: string }> }) {
  const { home, d } = await homePage(params);
  const weeks = await d.q("select week_start,version from latest_publications where home_id=$1 order by week_start desc limit 104", [home.id]);
  const packs = await d.q("select id,from_week,to_week,generated_name,generated_at,build_ms from audit_packs where home_id=$1 order by generated_at desc limit 20", [home.id]);
  // Default to the latest 12 weeks that have begun; future weeks have nothing signed yet.
  const begun = weeks.filter((w) => w.week_start <= ukToday()), pick = begun.length ? begun : weeks;
  return <><div className="head"><div><h1>Inspection audit pack</h1><p>A timestamped PDF and CSV set, organised by {home.jurisdiction === "cqc" ? "CQC Regulation 18" : "Care Inspectorate Quality Indicator 3.3"}. It uses only published snapshots and signed records, so later edits can&apos;t change it.</p></div></div>
    <section className="panel"><h2>Create a pack</h2>{weeks.length ? <PackForm homeId={home.id} weeks={weeks.map((w) => ({ value: w.week_start, label: fmtDate(w.week_start) }))} from={pick[Math.min(11, pick.length - 1)].week_start} to={pick[0].week_start} /> : <p className="empty">Publish at least one rota first. <Link href={`/h/${home.id}/rota`}>Open the rota</Link>.</p>}</section>
    <section className="panel"><h2>Previous packs</h2>{packs.length ? <ul className="list">{packs.map((p) => <li key={p.id}><span><Link href={`/h/${home.id}/audit/${p.id}`}>{fmtDate(p.from_week)} to {fmtDate(p.to_week)}</Link><br /><small>Created {fmtStamp(new Date(p.generated_at))} by {p.generated_name}</small></span><span className="row"><a href={`/api/export/${home.id}/pack/${p.id}/pdf`}>PDF</a><a href={`/api/export/${home.id}/pack/${p.id}/csv`}>CSV</a></span></li>)}</ul> : <p className="empty">Packs you create are kept here.</p>}</section></>;
}
