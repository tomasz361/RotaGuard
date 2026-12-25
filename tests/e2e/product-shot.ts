/** Takes the landing-page picture (public/rota.png) from a freshly seeded demo. Run against a server on BASE. */
import { chromium } from "playwright-core";
const BASE = process.env.BASE ?? "http://localhost:3000";
const browser = await chromium.launch({ channel: "msedge" });
const page = await browser.newPage({ viewport: { width: 1440, height: 760 }, deviceScaleFactor: 1.5, reducedMotion: "reduce" });
await page.goto(`${BASE}/login`);
await page.getByLabel("Email").fill("demo@rotaguard.example");
await page.getByLabel("Password", { exact: true }).fill("SafeStaffing-Demo");
await page.getByRole("button", { name: "Sign in" }).click();
await page.waitForURL(/\/h\//);
const home = page.url().match(/.*\/h\/[^/?]+/)![0], monday = new Date();
monday.setUTCDate(monday.getUTCDate() + 7 - ((monday.getUTCDay() + 6) % 7));
await page.goto(`${home}/rota?week=${monday.toISOString().slice(0, 10)}`);
await page.getByRole("tab", { name: /Warnings/ }).click();
await page.screenshot({ path: process.env.SHOT ?? "public/rota.png" });
await browser.close();
