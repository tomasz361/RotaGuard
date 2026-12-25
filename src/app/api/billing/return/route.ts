import { currentUser } from "@/server/auth";
import { appUrl } from "@/server/env";
import { db } from "@/server/db";
import { applyCheckout, configured, stripe } from "@/server/integrations";

/** Second trigger for provisioning: applies the plan straight away if the customer gets back before the webhook does. */
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("session_id"), user = await currentUser();
  if (id && user && configured.stripe()) {
    try {
      const s = await stripe().checkout.sessions.retrieve(id);
      if (s.client_reference_id === user.orgId) await (await db()).tx((t) => applyCheckout(t, s));
    } catch (e) { console.error("Could not confirm checkout on return; the webhook will apply it.", (e as Error).message); }
  }
  return Response.redirect(`${appUrl()}/account?billing=done`, 303);
}
