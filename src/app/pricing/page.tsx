import { Icon } from "@/components/icons";
import { Plans } from "@/components/plans";
import { Site } from "@/components/site";
import { PLANS, TRIAL_DAYS } from "@/domain/plans";

export const metadata = { title: "Pricing", description: `RotaGuard costs £${PLANS.single} a month for one care home, with no setup fee.` };
const FAQ: [string, string][] = [
  ["What does RotaGuard check before a rota goes out?", "Whether each shift has enough staff for the residents' assessed needs, a registered nurse in nursing homes and a medication-competent senior carer. It also checks 11 hours' rest between shifts, weekly hours, the 17-week average, and each person's NMC, SSSC, DBS or PVG and training dates."],
  ["How does the free pilot work?", `You have ${TRIAL_DAYS} days to use every feature. There is no card to enter. If you don't subscribe, your records stay available to view and export, but you can't make changes.`],
  ["Can we get help moving from Excel?", "Yes. On the Founding Home pilot we load your staff roster, training dates and shift patterns from your spreadsheets within 24 hours."],
  ["Do you charge per member of staff?", `No. A single home pays £${PLANS.single} a month and a group pays £${PLANS.multi} a month for each home, however many staff you have.`],
  ["What happens when someone calls in sick?", "Open the shift and choose Find cover. RotaGuard lists the staff who can work it without breaking a rest, hours or registration rule. If you have to accept a risk, you sign for it with a reason and a mitigation note."],
  ["What does an inspector receive?", "A timestamped PDF and a set of CSV files. They hold the published and actual rotas, staff registrations and training, and every signed override, mapped to CQC Regulation 18 or Care Inspectorate Quality Indicator 3.3."],
  ["Is AI used to decide whether a shift is safe?", "No. Fixed rules make every compliance decision and calculation. Claude is used only to word the summary at the front of an audit pack, and no staff names are sent to it."],
  ["Which payroll systems does it work with?", "It creates CSV files laid out for Sage 50, BrightPay and Xero, with regular hours, overtime, night and weekend enhancements and approved leave."],
  ["Do carers need to download an app?", "No. They clock in with a 4-digit PIN on a shared tablet or in a phone's web browser."],
];
export default function Page() {
  return <Site><main><div className="wrap"><div className="page-head"><h1>One flat price for each home</h1><p>Unlimited staff, no setup fee and no 12-month contract.</p></div><Plans /></div>
    <section className="faq"><h2>Questions managers ask</h2>{FAQ.map(([q, a], i) => <details key={q} open={i === 0}><summary>{q}<Icon name="right" /></summary><p>{a}</p></details>)}</section></main></Site>;
}
