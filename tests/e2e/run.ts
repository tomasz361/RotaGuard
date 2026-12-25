/** Drives the running app in a real browser through all 14 modules. Needs a freshly seeded demo database. */
import fs from "node:fs";
import { chromium, type Page } from "playwright-core";
import { addDays, mondayOf, ukToday } from "../../src/domain/time.ts";

const BASE = process.env.BASE ?? "http://localhost:3000", OUT = process.env.OUT ?? "tests/e2e/output", WEEK = mondayOf(ukToday()), NEXT = addDays(WEEK, 7);
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: process.env.CHANNEL ?? "msedge" });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const problems: string[] = [];
const watch = (p: Page) => { p.on("pageerror", (e) => problems.push(`page error: ${e.message}`)); p.on("console", (m) => { if (m.type() === "error" && !/status of 4\d\d/.test(m.text())) problems.push(`console: ${m.text()}`); }); p.on("response", (r) => { if (r.status() >= 500) problems.push(`${r.status()} ${r.url()}`); }); };
watch(page);
let failed = 0;
const step = async (name: string, fn: () => Promise<void>) => { const t = Date.now(); try { await fn(); console.log(`ok    ${name} (${Date.now() - t}ms)`); } catch (e) { failed++; console.log(`FAIL  ${name}\n      ${(e as Error).message.split("\n").slice(0, 4).join("\n      ")}`); await page.screenshot({ path: `${OUT}/fail-${failed}.png` }); await page.keyboard.press("Escape").catch(() => {}); } };
const expect = (v: unknown, msg: string) => { if (!v) throw new Error(msg); };
const shot = (n: string, p = page) => p.screenshot({ path: `${OUT}/${n}.png` });
const see = (t: string | RegExp, p = page) => p.getByText(t).first().waitFor({ timeout: 8000 });
const dialog = page.locator("dialog[open]");
const save = async (click: () => Promise<void>, name: string) => { const [d] = await Promise.all([page.waitForEvent("download"), click()]); await d.saveAs(`${OUT}/${name}`); return fs.readFileSync(`${OUT}/${name}`); };
page.setDefaultTimeout(10_000);
let home = "", kiosk = "";

await step("public site and sign-in", async () => {
  await page.goto(BASE); await shot("01-landing");
  await page.goto(`${BASE}/pricing`); await page.getByLabel("Number of homes").fill("4"); await see(/£920/); await page.getByText("Do you charge per member of staff?").click(); await see(/however many staff/); await shot("01b-pricing"); await page.goto(`${BASE}/security`); await see(/Certificates stay private/);
  await page.goto(`${BASE}/register`); expect(page.url().endsWith("/signup"), "old sign-up address"); await page.goto(BASE); await page.getByRole("button", { name: /Switch between/ }).first().click(); await page.goto(`${BASE}/login`); expect(await page.evaluate(() => document.documentElement.dataset.theme) === "dark", "dark theme not kept"); await shot("01c-login-dark"); await page.getByRole("button", { name: /Switch between/ }).click();
  await page.getByLabel("Email").fill("demo@rotaguard.example"); await page.getByLabel("Password", { exact: true }).fill("wrong-password"); await page.getByRole("button", { name: "Sign in" }).click();
  await see(/don't match/);
  await page.getByLabel("Password", { exact: true }).fill("SafeStaffing-Demo"); await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/h\//); home = page.url().replace(/\/$/, "");
});
if (!home) { console.log("Stopped: sign-in failed, so no other step can run. Is the database seeded?"); await browser.close(); process.exit(1); }
await step("9 command centre", async () => { await see("Open shift gaps"); await shot("02-dashboard"); });
await step("1 home profile: unit and shift pattern save and reload", async () => {
  await page.goto(`${home}/settings`); await shot("03-settings");
  await page.getByRole("button", { name: "Add shift pattern" }).click();
  await dialog.getByLabel("Name").fill("Twilight"); await dialog.getByLabel("Counts towards").selectOption("late"); await dialog.getByLabel("Starts").fill("16:00"); await dialog.getByLabel("Finishes").fill("22:00"); await dialog.getByRole("button", { name: "Save pattern" }).click();
  await see("Shift pattern saved."); await page.reload(); await see("Twilight");
  await page.getByLabel("Willow early minimum staff").fill("5"); await page.getByRole("button", { name: "Save minimums" }).click(); await see("Minimum staffing saved."); await page.reload();
  expect(await page.getByLabel("Willow early minimum staff").inputValue() === "5", "minimum did not persist");
  const row = page.locator("tr", { hasText: "Twilight" }); await row.getByRole("button", { name: "Archive" }).click(); await dialog.getByRole("button", { name: "Archive" }).click(); await see("Pattern archived.");
});
await step("2 staff: add, validate, edit, upload certificate, open it", async () => {
  await page.goto(`${home}/staff`); await shot("04-staff");
  await page.getByRole("button", { name: "Add staff member" }).click();
  await dialog.getByLabel("First name").fill("Test"); await dialog.getByLabel("Last name").fill("Nurse"); await dialog.getByLabel("Employee number").fill("9001"); await dialog.getByLabel("Role").selectOption("registered_nurse");
  await dialog.getByLabel("Start date").fill("2024-01-01"); await dialog.getByLabel("NMC PIN").fill("bad"); await dialog.getByLabel("NMC expiry").fill(addDays(WEEK, 400)); await dialog.getByLabel("Check date").fill("2025-06-01");
  await dialog.getByRole("button", { name: "Add staff member" }).click(); await see(/NMC PIN looks like/);
  await dialog.getByLabel("NMC PIN").fill("22b1234e"); await dialog.getByLabel("Has signed a 48-hour opt-out").check(); await dialog.getByLabel("Date signed").fill("2025-01-01"); await dialog.getByRole("button", { name: "Add staff member" }).click();
  await page.waitForURL(/staff\/[0-9a-f-]{36}/); await page.reload();
  expect(await page.getByLabel("NMC PIN").inputValue() === "22B1234E", "PIN not stored"); expect(await page.getByLabel("Has signed a 48-hour opt-out").isChecked(), "opt-out not stored");
  await page.getByLabel("File").setInputFiles({ name: "fake.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a pdf") }); await page.getByRole("button", { name: "Upload" }).click(); await see("Upload a PDF, JPG or PNG file.");
  await page.getByLabel("File").setInputFiles({ name: "nmc.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 demo") }); await page.getByRole("button", { name: "Upload" }).click(); await see("Document uploaded.");
  const href = await page.getByRole("link", { name: "nmc.pdf" }).getAttribute("href"); const r = await page.request.get(BASE + href); expect(r.ok() && (await r.text()).startsWith("%PDF"), "document can't be opened");
  const anon = await browser.newContext(); expect((await anon.request.get(BASE + href)).status() === 401, "document is public"); await anon.close();
});
await step("3 training and supervision", async () => {
  await page.getByRole("button", { name: "Record training" }).click(); await dialog.getByLabel("Date completed").fill(addDays(WEEK, -30)); await dialog.getByRole("button", { name: "Save training" }).click(); await see("Training recorded.");
  await page.getByRole("button", { name: "Record meeting" }).click(); await dialog.getByRole("button", { name: "Save meeting" }).click(); await see("Meeting recorded.");
  const section = (h: string) => page.locator("section.panel", { has: page.getByRole("heading", { name: h, exact: true }) });
  await section("Training").getByRole("button", { name: "Correct" }).click(); await dialog.getByLabel("Provider").fill("Corrected Provider"); await dialog.getByRole("button", { name: "Save correction" }).click(); await see("Training record corrected.");
  await section("Supervision and appraisal").getByRole("button", { name: "Correct" }).click(); await dialog.getByLabel("Notes").fill("Corrected note"); await dialog.getByRole("button", { name: "Save correction" }).click(); await see("Meeting corrected."); await see("Corrected note"); await shot("04b-staff-profile");
  await section("Supervision and appraisal").getByRole("button", { name: "Remove" }).click(); await dialog.getByRole("button", { name: "Remove" }).click(); await see("Meeting removed."); await see("None recorded yet.");
  const file = await page.getByRole("link", { name: "nmc.pdf" }).getAttribute("href"); await section("Documents").getByRole("button", { name: "Remove" }).click(); await dialog.getByRole("button", { name: "Remove" }).click(); await see("Document removed."); expect((await page.request.get(BASE + file)).status() === 404, "removed document still opens");
  await page.goto(`${home}/staff`); await see("Leave waiting for approval"); await page.getByRole("button", { name: "Approve" }).first().click(); await see("Leave approved.");
  await page.goto(`${home}/settings`); const fire = page.locator("tr", { hasText: "Fire Safety" }); await fire.getByRole("button", { name: "Archive" }).click(); await dialog.getByRole("button", { name: "Archive" }).click(); await see("Course archived."); await fire.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Add course" }).click(); await dialog.getByLabel("Name").fill("Fire Safety"); for (const r of ["Registered nurse", "Senior carer", "Care assistant", "Manager", "Ancillary"]) await dialog.getByLabel(r).check(); await dialog.getByRole("button", { name: "Save course" }).click(); await see("Course saved."); await fire.waitFor();
  await page.goto(`${home}/training`); await see("Oliver McGowan Tier 2"); await shot("05-training"); await page.getByRole("link", { name: "Supervision & appraisal" }).click(); await see("Last held"); await shot("06-supervision");
});
await step("12 acuity changes the rota requirement", async () => {
  await page.goto(`${home}/rota?week=${NEXT}`); const cell = page.locator(`[data-cell="Maple|${NEXT}|Early"] .count`); const before = await cell.textContent();
  await page.goto(`${home}/acuity`); await shot("07-acuity"); const maple = page.locator("section.panel", { has: page.getByRole("heading", { name: "Maple" }) });
  await maple.getByLabel("High").fill("9"); await maple.getByLabel("Low").fill("0"); await maple.getByRole("button", { name: "Save assessment" }).click(); await see(/Acuity saved/);
  await page.goto(`${home}/rota?week=${NEXT}`); const after = await cell.textContent(); expect(before !== after, `still ${after}`); console.log(`      Maple early went from ${before} to ${after}`);
  await page.goto(`${home}/acuity`); await maple.getByLabel("High").fill("2"); await maple.getByLabel("Low").fill("6"); await maple.getByRole("button", { name: "Save assessment" }).click(); await see(/Acuity saved/);
});
await step("4 rota: drag from staff list, then drag between days", async () => {
  await page.goto(`${home}/rota?week=${NEXT}`); await shot("08-rota-draft");
  const a = page.locator(`[data-cell="Willow|${NEXT}|Early"]`), b = page.locator(`[data-cell="Willow|${addDays(NEXT, 2)}|Late"]`);
  await page.getByLabel("Find staff").fill("Test Nurse"); await page.locator('[data-staff="Test Nurse"]').dragTo(a); await a.getByTitle(/^Test Nurse,/).waitFor();
  await a.getByTitle(/^Test Nurse,/).dragTo(b); await b.getByTitle(/^Test Nurse,/).waitFor(); expect(await a.getByTitle(/^Test Nurse,/).count() === 0, "shift was copied, not moved");
});
await step("5 + 6 checks: warnings listed, publishing blocked", async () => {
  await page.getByRole("tab", { name: /Warnings/ }).click(); await see(/Red:/); await shot("09-rota-warnings");
  await page.getByRole("button", { name: "Publish rota" }).click(); await see("This rota can't be published yet"); await shot("10-blocked"); await dialog.getByRole("button", { name: "Review warnings" }).click();
});
await step("find cover lists eligible staff", async () => {
  await page.getByRole("button", { name: `Add to Maple Early`, exact: false }).nth(5).click(); await dialog.getByRole("tab", { name: "Find cover" }).click(); await dialog.getByText(/average/).first().waitFor(); await shot("11-find-cover"); await dialog.getByRole("button", { name: "Close" }).click();
});
await step("7 overrides: needs reason, note, name and tick; then publishes", async () => {
  const fixHard = async () => { // shifts that can't be overridden have to come off the rota
    for (let i = 0; i < 12; i++) { const hard = page.locator(".rail .warn.red", { hasText: "Can't be overridden" }).first(); if (!(await hard.count())) return; const name = (await hard.locator("p").textContent())!.split(":")[0];
      const chips = page.locator(`.chip.red[title^="${name},"]`); const n = await chips.count(); expect(n > 0, `no shift for ${name}`); await chips.last().click(); await dialog.getByRole("button", { name: "Remove shift" }).click(); await page.waitForFunction(([x, y]) => document.querySelectorAll(".chip.red").length >= 0 && [...document.querySelectorAll(".chip.red")].filter((c) => (c as HTMLElement).title.startsWith(`${x},`)).length < (y as number), [name, n] as const); } };
  await fixHard();
  const boxes = page.locator(".rail .warn.red input[type=checkbox]"); const n = await boxes.count(); expect(n > 0, "nothing to override"); for (let i = 0; i < n; i++) await boxes.nth(i).check();
  await page.getByRole("button", { name: new RegExp(`Override ${n}`) }).click();
  await dialog.getByLabel("Reason").selectOption("MANAGER_COVER"); await dialog.getByLabel("Mitigation or compensatory rest").fill("Deputy manager covers the floor; compensatory rest given on Friday."); await dialog.getByLabel("Type your full name to sign").fill("Someone Else"); await dialog.getByLabel(/I have reviewed/).check();
  await dialog.getByRole("button", { name: "Sign override" }).click(); await see(/Type your own name/); await dialog.getByLabel("Type your full name to sign").fill("Priya Nair"); await shot("12-override"); await dialog.getByRole("button", { name: "Sign override" }).click(); await see("Override signed and logged.");
  await page.getByRole("button", { name: "Publish rota" }).click(); await see(/Published version 1/); await shot("13-published"); await page.goto(`${home}/overrides`); await see("Manager or on-call covering the gap"); await shot("14-overrides");
});
await step("8 planned vs actual: absence, bulk sign-off, correction", async () => {
  await page.goto(`${home}/reconcile`); await see("Clock-ins to check"); await shot("15-reconcile");
  await page.getByRole("button", { name: "Check", exact: true }).first().click(); await dialog.getByLabel("Unpaid break (minutes)").fill("15"); await dialog.getByLabel("Note").fill("Helped with a delivery."); await shot("15b-clock-review"); await dialog.getByRole("button", { name: "Save decision" }).click(); await see("Clock-in checked.");
  await page.goto(`${home}/reconcile?date=${addDays(ukToday(), -1)}`); await see("Extra hours outside the rota"); await see(/Helped with a delivery/); await page.goto(`${home}/reconcile`);
  await page.getByRole("button", { name: "Record", exact: true }).first().click(); await dialog.getByLabel("What happened?").selectOption("sickness"); await dialog.getByLabel("Who covered?").selectOption("agency"); await dialog.getByLabel("Agency", { exact: true }).fill("Test Agency"); await dialog.getByLabel("Worker's name").fill("A Worker"); await dialog.getByLabel("Note").fill("Called in sick"); await dialog.getByRole("button", { name: "Sign off" }).click(); await see("Shift signed off.");
  await page.getByRole("button", { name: /Sign off \d+ as worked/ }).click(); await see(/shifts signed off/);
});
await step("13 kiosk: pair, wrong PIN, clock in, double tap", async () => {
  await page.goto(`${home}/settings`); await page.getByRole("button", { name: "Create clock-in link" }).click(); kiosk = await page.getByLabel("Clock-in link").inputValue();
  const c = await browser.newContext({ viewport: { width: 1024, height: 768 } }), k = await c.newPage(); watch(k); await k.goto(kiosk); await k.getByRole("button", { name: "Link this device" }).click(); await k.waitForURL(/kiosk$/); await shot("16-kiosk", k);
  const btn = k.locator(".names button", { hasText: /Not rostered now/ }).first(); const name = (await btn.innerText()).split("\n")[0]; await btn.click(); await k.keyboard.type("1111"); await see(/PIN isn't right/, k); await shot("17-kiosk-pin", k);
  for (const x of "4826") await k.getByRole("button", { name: x, exact: true }).click(); await see(/Clocked in at/, k);
  await k.locator(".names button", { hasText: name }).first().click(); await k.keyboard.type("4826"); await see(/already clocked in/, k); await c.close();
});
await step("10 + 11 audit pack: PDF and CSV within 10 seconds", async () => {
  await page.goto(`${home}/audit`); const t = Date.now(); await page.getByRole("button", { name: "Create audit pack" }).click(); await page.waitForURL(/audit\/[0-9a-f-]{36}/); await see("Publication record");
  const pdf = await save(() => page.getByRole("link", { name: "Download PDF" }).click(), "pack.pdf"); const ms = Date.now() - t; const zip = await save(() => page.getByRole("link", { name: "Download CSV" }).click(), "pack.zip");
  expect(pdf.subarray(0, 4).toString() === "%PDF" && zip.subarray(0, 2).toString() === "PK", "bad files"); expect(ms < 10_000, `took ${ms}ms`); console.log(`      pack and PDF ready in ${ms}ms`); await page.waitForTimeout(300); await shot("18-pack");
});
await step("14 payroll exports", async () => {
  await page.goto(`${home}/payroll`); await shot("19-payroll"); const s = (await save(() => page.getByRole("link", { name: "Sage 50" }).click(), "sage.csv")).toString(); expect(s.startsWith("Employee Reference,Payment Reference,Hours,Rate\r\n1"), s.slice(0, 80));
  const b = (await save(() => page.getByRole("link", { name: "BrightPay" }).click(), "brightpay.csv")).toString(); expect(b.startsWith("Employee works number"), "BrightPay"); const x = (await save(() => page.getByRole("link", { name: "Xero" }).click(), "xero.csv")).toString(); expect(x.startsWith("Employee Number"), "Xero");
});
await step("sign-up creates an isolated customer", async () => {
  const c = await browser.newContext(), p = await c.newPage(); watch(p); await p.goto(`${BASE}/signup`); const f = (l: string, v: string) => p.getByLabel(l, { exact: true }).fill(v);
  await f("Your name", "New Owner"); await p.getByLabel("Work email").fill(`new${Date.now()}@example.com`); await p.getByLabel("Password", { exact: true }).fill("long-enough-password"); await f("Company or provider name", "New Co"); await f("Home name", "New Home"); await f("Beds", "20"); await p.getByRole("button", { name: "Start free pilot" }).click(); await p.waitForURL(/settings/); await shot("20-new-home", p);
  expect((await p.goto(home))!.status() === 404, "another customer's home is visible"); const id = home.split("/h/")[1];
  const r = await p.evaluate(async (x) => (await fetch("/api/a/clearWeek", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(x) })).status, { homeId: id, weekStart: WEEK }); expect(r === 404, `cross-tenant write returned ${r}`);
  await p.goto(`${BASE}/start`); await see("Command centre", p); await shot("21-empty-dashboard", p); await c.close();
});
await step("requests from another site are refused", async () => { const r = await page.request.post(`${BASE}/api/a/logout`, { data: {}, headers: { Origin: "https://evil.example" } }); expect(r.status() === 403, String(r.status())); });
await step("phone layout has no sideways page scroll", async () => {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, storageState: await ctx.storageState() }), p = await c.newPage(); watch(p); const wide: string[] = [];
  for (const u of ["", "/rota", "/staff", "/training", "/acuity", "/overrides", "/reconcile", "/audit", "/payroll", "/settings"]) { await p.goto(home + u); const w = await p.evaluate(() => document.documentElement.scrollWidth); if (w > 391) wide.push(`${u || "/"} is ${w}px wide`); if (!u || u === "/rota") await shot(`22-phone${u.replace("/", "-")}`, p); } await p.goto(BASE); await shot("23-phone-landing", p); const lw = await p.evaluate(() => document.documentElement.scrollWidth); if (lw > 391) wide.push(`landing is ${lw}px wide`); for (const u of ["/pricing", "/security"]) { await p.goto(BASE + u); const x = await p.evaluate(() => document.documentElement.scrollWidth); if (x > 391) wide.push(`${u} is ${x}px wide`); } expect(!wide.length, wide.join("; ")); await c.close();
});
await browser.close();
if (problems.length) console.log("\nBrowser problems:\n" + [...new Set(problems)].join("\n"));
console.log(failed || problems.length ? `\n${failed} failed, ${problems.length} browser problems` : "\nAll browser checks passed");
process.exit(failed || problems.length ? 1 : 0);
