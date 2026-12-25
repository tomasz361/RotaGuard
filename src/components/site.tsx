"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { CONTACT } from "@/domain/plans";
import { Brand } from "./brand";
import { ThemeButton } from "./theme";

export function Site({ children }: { children: ReactNode }) {
  const path = usePathname();
  return <div className="site">
    <header className="site-head"><div className="wrap wide"><Brand /><nav aria-label="Site"><Link href="/#features">What it checks</Link><Link href="/#how-it-works">How it works</Link><Link href="/pricing" aria-current={path === "/pricing" ? "page" : undefined}>Pricing</Link></nav>
      <div className="end"><ThemeButton />{path !== "/login" && <Link className="btn ghost small" href="/login">Sign in</Link>}</div></div></header>
    {children}
    <footer className="site-foot"><div className="wrap wide"><p>RotaGuard supports your compliance work. Registered managers remain responsible for staffing decisions.</p><nav aria-label="Footer"><Link href="/pricing">Pricing</Link><Link href="/security">Data and security</Link><a href={`mailto:${CONTACT}`}>{CONTACT}</a></nav></div></footer>
  </div>;
}
