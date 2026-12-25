"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Brand } from "./brand";
import { Avatar, Icon, type IconName } from "./icons";
import { ThemeButton } from "./theme";
import { api } from "./ui";

const MENU: { title: string; links: [string, string, IconName][] }[] = [
  { title: "Plan", links: [["", "Command centre", "gauge"], ["/rota", "Weekly rota", "calendar"], ["/staff", "Staff", "people"], ["/training", "Training & supervision", "book"], ["/acuity", "Resident acuity", "heart"]] },
  { title: "Evidence", links: [["/overrides", "Overrides", "pen"], ["/reconcile", "Planned vs actual", "swap"], ["/audit", "Audit pack", "folder"]] },
  { title: "Run the home", links: [["/payroll", "Payroll", "pound"], ["/settings", "Home settings", "cog"]] },
];
export function Frame({ homes, homeId, user, banner, children }: { homes: { id: string; name: string }[]; homeId: string | null; user: string; banner?: ReactNode; children: ReactNode }) {
  const path = usePathname(), router = useRouter(), [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  const base = homeId ? `/h/${homeId}` : null;
  return <div className="frame">
    <aside className={open ? "side open" : "side"}>
      <div className="bar"><Brand href={base ?? "/account"} /><button className="btn ghost small menu-btn" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name={open ? "close" : "menu"} />Menu</button></div>
      <div className="menu">
        {homes.length > 1 ? <label className="home-pick"><span className="sr">Care home</span><select value={homeId ?? ""} onChange={(e) => router.push(`/h/${e.target.value}`)}>{!homeId && <option value="">Choose a home</option>}{homes.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</select></label>
          : <div className="home-name">{homes[0]?.name}</div>}
        {base && <nav aria-label="Main">{MENU.map((g) => <div key={g.title}><h2>{g.title}</h2>{g.links.map(([to, label, icon]) => { const href = base + to, on = to ? path.startsWith(href) : path === href; return <Link key={to} href={href} aria-current={on ? "page" : undefined}><Icon name={icon} />{label}</Link>; })}</div>)}</nav>}
        <div className="foot"><Avatar name={user} /><div><div>{user}</div><div className="row"><Link href="/account">Account</Link><button className="link" onClick={async () => { await api("logout"); location.href = "/login"; }}>Sign out</button></div></div><ThemeButton /></div>
      </div>
    </aside>
    <main className="main">{banner}{children}</main>
  </div>;
}
