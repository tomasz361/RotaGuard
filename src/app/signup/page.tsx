import Link from "next/link";
import { SignupForm } from "@/components/auth-forms";
import { Icon } from "@/components/icons";
import { Site } from "@/components/site";
import { PLANS, TRIAL_DAYS } from "@/domain/plans";
export const metadata = { title: "Start your free pilot" };
export default function Page() {
  return <Site><main className="wrap join"><div><h1>Try it on your own rota.</h1><p className="muted">Register your first home now. You can add more homes and units afterwards.</p><ul className="ticks">{[`Free for ${TRIAL_DAYS} days, with no card to enter`, `Then £${PLANS.single} a month for one home, or £${PLANS.multi} a home for two or more`, "Unlimited staff and no setup fee"].map((x) => <li key={x}><Icon name="check" />{x}</li>)}</ul></div>
    <div className="panel"><SignupForm /><p className="center" style={{ margin: "1rem 0 0" }}>Already have an account? <Link href="/login">Sign in</Link></p></div></main></Site>;
}
