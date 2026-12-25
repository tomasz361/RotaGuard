import type Stripe from "stripe";
import { db } from "@/server/db";
import { applyCheckout, applySubscription, configured, stripe } from "@/server/integrations";

export async function POST(req: Request) {
  if (!configured.stripe() || !process.env.STRIPE_WEBHOOK_SECRET) return new Response("Stripe is not configured", { status: 503 });
  let event: Stripe.Event;
  try { event = await stripe().webhooks.constructEventAsync(await req.text(), req.headers.get("stripe-signature") ?? "", process.env.STRIPE_WEBHOOK_SECRET); }
  catch { return new Response("Invalid signature", { status: 400 }); }
  // Fetch the current subscription first: Stripe can deliver events out of order, so the event's own copy may be stale.
  const sub = event.type.startsWith("customer.subscription.") ? await stripe().subscriptions.retrieve((event.data.object as Stripe.Subscription).id) : null;
  await (await db()).tx(async (t) => {
    // The event id and its effect commit together, so a repeat delivery is ignored and a failed one is retried.
    const fresh = await t.q("insert into stripe_events(id,type) values ($1,$2) on conflict do nothing returning id", [event.id, event.type]);
    if (!fresh.length) return;
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") await applyCheckout(t, event.data.object);
    else if (sub) await applySubscription(t, sub);
  });
  return Response.json({ received: true });
}
