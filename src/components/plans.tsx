"use client";
import Link from "next/link";
import { useState } from "react";
import { PLANS, TRIAL_DAYS } from "@/domain/plans";
import { Icon } from "./icons";

const Ticks = ({ items }: { items: string[] }) => <ul className="ticks">{items.map((x) => <li key={x}><Icon name="check" />{x}</li>)}</ul>;
const gbp = (n: number) => `£${n.toLocaleString("en-GB")}`;
export function Plans() {
  const [text, setText] = useState("2"), homes = Math.max(2, Math.min(500, Math.floor(Number(text)) || 2));
  return <div className="plans">
    <section className="plan"><h2>Single Home</h2><p>Safe rotas and inspection evidence for one care home.</p><div className="price">{gbp(PLANS.single)} <small>a month</small></div>
      <Ticks items={["Unlimited staff logins, no setup fee", "Rota boards for every unit", "Checks for staffing, skill mix, rest and hours", "NMC, SSSC, DBS and PVG expiry warnings", "Training matrix, supervision and appraisals", "Resident acuity to care hours", "Tablet and mobile clock-in", "Audit packs for CQC and the Care Inspectorate", "Payroll files for Sage 50, BrightPay and Xero"]} />
      <Link className="btn ghost large" href="/signup">Start free pilot</Link><small>{TRIAL_DAYS} days free. No card needed.</small></section>
    <section className="plan main"><h2>Multi-Facility</h2><p>One account for two homes or more, in England, Scotland or both.</p>
      <label className="field"><span>Number of homes</span><input type="number" min={2} max={500} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => setText(String(homes))} /></label>
      <div className="price" aria-live="polite">{gbp(PLANS.multi * homes)} <small>a month</small></div><small className="left">{homes} homes at {gbp(PLANS.multi)} each</small>
      <Ticks items={["Everything in Single Home, for each home", "Switch between homes in one click", "English and Scottish rules side by side", "Owner, manager and viewer access", "One bill for the whole group"]} />
      <Link className="btn large" href="/signup">Start free pilot</Link><small>{TRIAL_DAYS} days free. No card needed.</small></section>
  </div>;
}
