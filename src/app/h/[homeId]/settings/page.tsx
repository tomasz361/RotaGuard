import { homePage } from "@/server/page";
import { Courses, HomeForm, Kiosk, PayrollSettings, Templates, Units } from "@/components/setup-forms";
import { DEFAULT_PAYROLL } from "@/domain/payroll";

export const metadata = { title: "Home settings" };
export default async function Page({ params }: { params: Promise<{ homeId: string }> }) {
  const { home, d } = await homePage(params), { kiosk_token_hash: kiosk, ...h } = home;
  const units = await d.q("select id,name,beds from units where home_id=$1 and not archived order by sort", [home.id]), rules = await d.q("select r.* from staffing_rules r join units u on u.id=r.unit_id where u.home_id=$1", [home.id]);
  const templates = await d.q("select id,name,kind,start_min,end_min,break_min,is_standard from shift_templates where home_id=$1 and not archived order by array_position(array['early','late','night'],kind),start_min", [home.id]), courses = await d.q("select * from courses where home_id=$1 and not archived order by sort", [home.id]);
  const beds = units.reduce((n, u) => n + u.beds, 0);
  return <><div className="head"><div><h1>Home settings</h1><p>These set the rules every rota is checked against.</p></div></div>
    <nav className="jump" aria-label="Settings sections">{[["profile", "Profile"], ["units", "Units and minimums"], ["patterns", "Shift patterns"], ["courses", "Mandatory training"], ["clock", "Clock-in devices"], ["pay", "Payroll rules"]].map(([k, v]) => <a key={k} href={`#${k}`}>{v}</a>)}</nav>
    <section className="panel" id="profile"><h2>Care home profile</h2><HomeForm h={h} /></section>
    <section className="panel" id="units"><h2>Units and minimum staffing</h2>{beds !== home.bed_count && <p className="banner">Your units add up to {beds} beds, but the home is registered for {home.bed_count}.</p>}<Units homeId={home.id} units={units} rules={rules} nursing={home.care_type === "nursing"} /></section>
    <section className="panel" id="patterns"><h2>Shift patterns</h2><Templates homeId={home.id} templates={templates} /></section>
    <section className="panel" id="courses"><h2>Mandatory training</h2><Courses homeId={home.id} courses={courses} /></section>
    <div className="cols"><section className="panel" id="clock"><h2>Clock-in devices</h2><Kiosk homeId={home.id} paired={!!kiosk} /></section><section className="panel" id="pay"><h2>Payroll rules</h2><PayrollSettings homeId={home.id} c={{ ...DEFAULT_PAYROLL, ...home.payroll_config }} /></section></div></>;
}
