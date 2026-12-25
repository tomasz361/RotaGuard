import type { IconName } from "@/components/icons";
import { Icon } from "@/components/icons";
import { Site } from "@/components/site";

export const metadata = { title: "Data and security" };
const POINTS: [IconName, string, string][] = [
  ["people", "Each customer sees only its own homes", "Every request is checked on the server against the signed-in person's organisation and access level: owner, manager or viewer."],
  ["pen", "Signed evidence can't be rewritten", "Published rotas, overrides and shift sign-offs are add-only in the database. A correction is saved as a new entry beside the original. Each published rota carries a digital fingerprint that is checked again when an audit pack is made."],
  ["folder", "Certificates stay private", "Staff documents open only for signed-in people with access to that home. There are no public links."],
  ["shield", "Passwords and PINs are never stored as typed", "Both are kept as salted hashes, so nobody can read them back, including us."],
  ["spark", "Staff names are not sent to AI", "The audit pack summary is worded from totals and trends. Names, registration numbers and documents are left out."],
  ["cog", "Only the cookies needed to work", "RotaGuard sets cookies to keep you signed in and to link a clock-in tablet. It has no advertising or analytics cookies."],
];
export default function Page() {
  return <Site><main className="wrap" style={{ paddingBottom: "4rem" }}><div className="page-head"><h1>How RotaGuard protects staff records</h1><p>What the software does with the information a care home puts into it.</p></div><ul className="points">{POINTS.map(([icon, t, s]) => <li key={t}><Icon name={icon} /><div><h3>{t}</h3><p>{s}</p></div></li>)}</ul></main></Site>;
}
