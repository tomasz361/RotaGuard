import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { Toaster } from "@/components/ui";
import { THEME_SCRIPT } from "@/components/theme";
import "./globals.css";

const font = Inter({ subsets: ["latin"], variable: "--font", display: "swap", adjustFontFallback: false });
export const metadata: Metadata = { title: { default: "RotaGuard: safe staffing for UK care homes", template: "%s | RotaGuard" }, description: "Check every care home shift against dependency, skill mix, rest rules and registrations before the rota is published." };
export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en-GB" className={font.variable} suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} /></head><body><Toaster>{children}</Toaster></body></html>;
}
