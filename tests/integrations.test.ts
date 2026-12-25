import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Stripe from "stripe";
import { migrate, openDb, setDb, type Db } from "@/server/db";
import { applyCheckout } from "@/server/integrations";
import { summaryFacts, writeSummary } from "@/server/summary";
import { POST as stripeWebhook } from "@/app/api/stripe/webhook/route";
import type { PackContent } from "@/server/audit";

const pack = { home: { jurisdiction: "cqc", care_type: "nursing" }, weeks: [{}], variance: [], overrides: [], totals: { shifts: 40, signed: 38, planned: 16800, worked: 15000, bank: 420, agency: 840, sickness: 420, uncovered: 0, unitShifts: 21, belowRequired: 0, withoutNurse: 0, withoutMedSenior: 0, trainingGaps: 3, supervisionOverdue: 1, registrationGaps: 0 } } as unknown as PackContent;

describe("Claude summary, against a stand-in API", () => {
  let server: http.Server, reply: any, status = 200, seen: any;
  beforeAll(async () => {
    server = http.createServer((q, s) => { let b = ""; q.on("data", (x) => (b += x)); q.on("end", () => { seen = { url: q.url, headers: q.headers, body: JSON.parse(b) }; s.writeHead(status, { "content-type": "application/json" }); s.end(JSON.stringify(reply)); }); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; process.env.ANTHROPIC_API_KEY = "test";
  });
  afterAll(() => { server.close(); delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_BASE_URL; });
  const say = (text: string, stop = "end_turn") => { status = 200; reply = { id: "m", type: "message", role: "assistant", model: "claude-opus-5-6", content: [{ type: "text", text }], stop_reason: stop, usage: { input_tokens: 500, output_tokens: 90 } }; };
  it("uses the prose when every figure is one we supplied", async () => {
    say("Staffing picture\n38 of 40 shifts were signed off.");
    expect(await writeSummary(pack)).toMatchObject({ source: "claude", input: 500, output: 90 });
    expect(seen.body).toMatchObject({ model: "claude-opus-5-6", output_config: { effort: "low" }, fallbacks: "default" });
    expect(JSON.parse(seen.body.messages[0].content)).toEqual(summaryFacts(pack));
  });
  it("discards prose with an invented figure", async () => { say("Agency use rose by 27 per cent."); expect(await writeSummary(pack)).toMatchObject({ source: "template", note: expect.stringContaining("discarded") }); });
  it("falls back on a refusal, a cut-off reply and an API error", async () => {
    say("Partial", "max_tokens"); expect((await writeSummary(pack)).source).toBe("template");
    say("", "refusal"); expect((await writeSummary(pack)).source).toBe("template");
    status = 400; reply = { type: "error", error: { type: "invalid_request_error", message: "no" } }; expect((await writeSummary(pack)).source).toBe("template");
  });
});

describe("Stripe provisioning", () => {
  let d: Db, org: string;
  const session = (o: object = {}) => ({ id: "cs_1", object: "checkout.session", status: "complete", payment_status: "paid", client_reference_id: org, metadata: { plan: "multi" }, customer: "cus_1", subscription: "sub_1", ...o }) as unknown as Stripe.Checkout.Session;
  const plan = async () => (await d.q("select plan,billing_status from organisations where id=$1", [org]))[0];
  beforeAll(async () => {
    Object.assign(process.env, { STRIPE_SECRET_KEY: "sk_test_x", STRIPE_PRICE_SINGLE: "p1", STRIPE_PRICE_MULTI: "p2", STRIPE_WEBHOOK_SECRET: "whsec_test", PGLITE_DIR: "memory://" });
    d = await openDb(""); await migrate(d); setDb(d); org = (await d.q("insert into organisations(name) values ('T') returning id"))[0].id;
  });
  afterAll(() => d.close());
  const post = async (event: object, secret = "whsec_test") => { const body = JSON.stringify(event); return stripeWebhook(new Request("http://x/api/stripe/webhook", { method: "POST", body, headers: { "stripe-signature": await new Stripe("sk_test_x").webhooks.generateTestHeaderStringAsync({ payload: body, secret }) } })); };
  it("ignores an unpaid checkout", async () => { expect(await applyCheckout(d, session({ payment_status: "unpaid" }))).toBe(false); expect(await plan()).toEqual({ plan: "trial", billing_status: "trialing" }); });
  it("rejects a forged webhook", async () => { expect((await post({ id: "evt_0", object: "event", type: "checkout.session.completed", data: { object: session() } }, "whsec_wrong")).status).toBe(400); expect((await plan()).plan).toBe("trial"); });
  it("applies a paid checkout once, and the return page can repeat it safely", async () => {
    const e = { id: "evt_1", object: "event", type: "checkout.session.completed", data: { object: session() } };
    expect((await post(e)).status).toBe(200); expect((await post(e)).status).toBe(200); expect(await applyCheckout(d, session())).toBe(true);
    expect(await plan()).toEqual({ plan: "multi", billing_status: "active" }); expect(await d.q("select 1 from stripe_events")).toHaveLength(1);
  });
});
