import Image from "next/image";
import Link from "next/link";
import { Icon, type IconName } from "@/components/icons";
import { Site } from "@/components/site";
import { CONTACT, PLANS, TRIAL_DAYS } from "@/domain/plans";

const DAY: [string, string, string, string, string][] = [
  ["07:00", "Early", "5 of 5 on shift, nurse on duty", "green", "Safe"],
  ["14:00", "Late", "3 of 4 on shift, no registered nurse", "red", "Blocked"],
  ["21:00", "Night", "Agency cover, risk signed by the manager", "amber", "Signed for"],
];
const REASONS: [IconName, string, string][] = [
  ["shield", "Be ready when the inspector arrives.", "Unsafe shifts are blocked before they are published. Every exception has a reason, a mitigation note and a signature, and it all goes into one audit pack."],
  ["people", "Fill the gap before you ring the agency.", "Shortfalls show up to four weeks ahead. Find cover lists your own permanent and bank staff who can take the shift without breaking a rest or hours rule."],
  ["clock", "Give managers their evenings back.", "Resident need, registrations, clock-ins and payroll hours sit in one place, so nobody retypes a timesheet from a spreadsheet."],
];
const STEPS: [string, string][] = [
  ["Set up your home", "Choose residential or nursing, and CQC or the Care Inspectorate. Add your units, shift patterns, staff registrations and training dates."],
  ["Enter resident need", "Count residents who need low, medium, high or 1-to-1 care. RotaGuard works out the direct and indirect care hours each shift needs."],
  ["Build and check the rota", "Drag staff onto shifts or copy last week. Red and amber warnings appear as you go, with the regulation behind each one."],
  ["Sign off and export", "Staff clock in with a PIN. Sign off what was worked, then download the audit pack and the payroll file."],
];
const MODULES: { title: string; items: [IconName, string, string][] }[] = [
  { title: "Plan safe rotas", items: [
    ["home", "Home profile", "Care type, regulator, beds, units and shift patterns."],
    ["people", "Staff and registrations", "NMC, SSSC, DBS and PVG dates, opt-outs and certificates."],
    ["book", "Training and supervision", "Safeguarding to Oliver McGowan, with appraisals."],
    ["heart", "Resident acuity", "Care hours for every early, late and night shift."],
    ["calendar", "Weekly rota", "Drag and drop by unit, copy last week, publish in one click."]] },
  { title: "Prove it to an inspector", items: [
    ["check", "Staffing and skill mix", "Nurse and medication-competent senior cover on each shift."],
    ["alert", "Hours and registrations", "11 hours' rest, 48-hour weeks and expired registrations."],
    ["pen", "Signed overrides", "Reason, mitigation, name and time for each accepted risk."],
    ["folder", "Audit pack", "PDF and CSV evidence, frozen when each rota was published."],
    ["spark", "Plain-English summary", "Claude words it. Fixed rules do every calculation."]] },
  { title: "Run the week", items: [
    ["gauge", "Command centre", "Traffic lights for gaps, expiries, supervision and overrides."],
    ["clock", "PIN clock-in", "A tablet by the door, or a phone. No app to download."],
    ["swap", "Planned vs actual", "Sickness, bank and agency cover over a rolling 12 weeks."],
    ["pound", "Payroll files", "Laid out for Sage 50, BrightPay and Xero."]] },
];
export default function Page() {
  return <Site><main>
    <section className="hero"><div className="wrap"><div><span className="pill">The CQC and Care Inspectorate safe staffing shield</span><h1>Every shift safely covered.</h1><p className="lede">RotaGuard checks each care home shift against resident need, skill mix, rest rules and staff registrations before you publish. The proof is one click away.</p>
      <div className="row"><Link className="btn large" href="/signup">Start your {TRIAL_DAYS}-day free pilot</Link><Link className="btn ghost large" href="/pricing">See pricing</Link></div></div>
      <div className="day"><header><div className="row spread"><div><p>Willow unit</p><h2>Wednesday</h2></div><span className="tag">Example</span></div><dl><div><dt>care places filled</dt><dd>10 of 11</dd></div><div><dt>red warning</dt><dd>1</dd></div><div><dt>risk signed for</dt><dd>1</dd></div></dl></header>
        <ul>{DAY.map(([time, name, note, tone, word]) => <li key={time}><time>{time}</time><div><b>{name}</b><small>{note}</small></div><span className={`tag ${tone}`}>{word}</span></li>)}</ul><footer>This rota can&apos;t be published until the late shift has a nurse or the manager signs for the risk.</footer></div></div></section>
    <section className="band tint"><div className="wrap pair"><div><h2>Safe on paper, and on the day.</h2><p className="sub">Built for independent care homes in England and Scotland, usually 20 to 60 beds.</p></div><ul className="points">{REASONS.map(([icon, t, s]) => <li key={t}><Icon name={icon} /><div><h3>{t}</h3><p>{s}</p></div></li>)}</ul></div></section>
    <section className="band" id="how-it-works"><div className="wrap"><h2>From spreadsheet to inspection-ready rota</h2><p className="sub">On the Founding Home pilot, we load your staff roster, training dates and shift patterns from Excel within 24 hours.</p>
      <ol className="steps">{STEPS.map(([t, s], i) => <li key={t}><b>Step {i + 1}</b><h3>{t}</h3><p>{s}</p></li>)}</ol>
      <div className="callout"><h3>One avoided agency shift can cover the month</h3><p>A 12-hour agency shift at £25 an hour costs £300. RotaGuard costs £{PLANS.single} a month for a single home, with unlimited staff and no setup fee.</p></div></div></section>
    <section className="band tint" id="features"><div className="wrap"><h2>Everything checked, from first draft to payroll file</h2><Image className="shot" src="/rota.png" width={1440} height={760} alt="The weekly rota for a demonstration care home, with staffing counts on every shift and a list of warnings to resolve" unoptimized />
      <div className="modules">{MODULES.map((m) => <div key={m.title}><h3>{m.title}</h3><ul>{m.items.map(([icon, t, s]) => <li key={t}><Icon name={icon} /><div><b>{t}</b><span>{s}</span></div></li>)}</ul></div>)}</div></div></section>
    <section className="cta"><div className="wrap"><h2>See your own rota checked before the next one goes out.</h2><div><p>Tell us how your home plans its shifts today, or start the pilot now. There is no card to enter.</p><p><Link className="btn large" href="/signup">Start free pilot</Link></p><a href={`mailto:${CONTACT}`}>{CONTACT}</a></div></div></section>
  </main></Site>;
}
