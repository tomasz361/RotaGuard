import Link from "next/link";
import { Frame } from "@/components/frame";
import { listHomes } from "@/server/auth";
import { homePage } from "@/server/page";
import { daysBetween, ukToday } from "@/domain/time";

export default async function Layout({ children, params }: { children: React.ReactNode; params: Promise<{ homeId: string }> }) {
  const { user, home } = await homePage(params);
  const homes = (await listHomes(user.orgId)).map((h) => ({ id: h.id, name: h.name }));
  const o = user.org, left = o.trialEndsOn ? daysBetween(ukToday(), o.trialEndsOn) : 99;
  const banner = !o.canWrite ? <div className="banner"><b>Your {o.billingStatus === "trialing" ? "trial" : "subscription"} has ended.</b> You can still view and export every record. <Link href="/account">Subscribe to make changes</Link>.</div>
    : o.billingStatus === "past_due" ? <div className="banner">Your last payment didn't go through. <Link href="/account">Update your card</Link> to avoid losing access.</div>
    : o.billingStatus === "trialing" && left <= 7 ? <div className="banner">Your trial ends in {left} {left === 1 ? "day" : "days"}. <Link href="/account">Choose a plan</Link>.</div> : null;
  return <Frame homes={homes} homeId={home.id} user={user.name} banner={banner}>{children}</Frame>;
}
