import Link from "next/link";
import { requireUser, listHomes } from "@/server/auth";
import { db } from "@/server/db";
import { Frame } from "@/components/frame";
import { AddHome, Billing, Invite } from "@/components/setup-forms";
import { ConfirmButton } from "@/components/ui";
import { configured } from "@/server/integrations";
import { TRIAL_DAYS } from "@/domain/plans";
import { fmtDate } from "@/domain/time";

export const metadata = { title: "Account" };
export default async function Page({ searchParams }: { searchParams: Promise<{ billing?: string }> }) {
  const u = await requireUser(), homes = await listHomes(u.orgId), users = await (await db()).q("select id,name,email,job_title,role,password_hash is not null ready from users where org_id=$1 order by role desc,name", [u.orgId]), owner = u.role === "owner", o = u.org;
  const plan = { trial: `${TRIAL_DAYS}-day pilot`, single: "Single Home", multi: "Multi-Facility" }[o.plan], status = { trialing: o.canWrite ? `Free until ${fmtDate(o.trialEndsOn)}` : `Ended ${fmtDate(o.trialEndsOn)}`, active: "Active", past_due: "Payment overdue", cancelled: "Cancelled" }[o.billingStatus];
  return <Frame homes={homes.map((h) => ({ id: h.id, name: h.name }))} homeId={null} user={u.name}><div className="head"><div><h1>{o.name}</h1><p>Homes, people and billing.</p></div></div>
    {(await searchParams).billing === "done" && <div className="banner">{o.billingStatus === "active" ? "Thank you. Your subscription is active." : "Thank you. We're confirming your payment. Refresh this page in a minute."}</div>}
    <section className="panel"><div className="row spread"><h2>Care homes</h2>{owner && <AddHome />}</div><ul className="list">{homes.map((h) => <li key={h.id}><span><Link href={`/h/${h.id}`}>{h.name}</Link><br /><small>{h.care_type === "nursing" ? "Nursing" : "Residential"}, {h.bed_count} beds, {h.jurisdiction === "cqc" ? "CQC" : "Care Inspectorate"}</small></span></li>)}</ul></section>
    <section className="panel"><h2>Plan</h2><p><b>{plan}</b>. {status}.</p>{owner ? configured.stripe() ? <Billing canPortal={o.hasStripe} canCheckout={o.billingStatus === "trialing" || o.billingStatus === "cancelled"} homes={homes.length} /> : <p className="muted">Online billing isn&apos;t connected on this installation.</p> : <p className="muted">Only the account owner can change the plan.</p>}</section>
    <section className="panel"><div className="row spread"><h2>People with access</h2>{owner && <Invite />}</div><div className="scroll"><table><thead><tr><th>Name</th><th>Job title</th><th>Access</th><th>Status</th><th /></tr></thead><tbody>{users.map((x) => <tr key={x.id}><td>{x.name}<br /><small>{x.email}</small></td><td>{x.job_title}</td><td>{({ owner: "Owner", manager: "Manager", viewer: "Viewer" } as any)[x.role]}</td><td>{x.ready ? "Active" : <span className="tag amber">Invited</span>}</td><td>{owner && x.role !== "owner" && <ConfirmButton label="Remove access" question={`Remove ${x.name}'s access? Everything they signed stays on record.`} action="removeUser" body={{ userId: x.id }} ok="Access removed." />}</td></tr>)}</tbody></table></div></section></Frame>;
}
