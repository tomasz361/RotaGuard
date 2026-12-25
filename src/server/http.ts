import { AppError, publicError } from "./errors.ts";

/** Refuses state-changing requests that a different website caused the browser to send. */
export function assertSameOrigin(req: Request) {
  const site = req.headers.get("sec-fetch-site");
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if ((site && site !== "same-origin") || (origin && new URL(origin).host !== host)) throw new AppError(403, "That request came from another site.");
}
export const fail = (e: unknown) => { const { status, message, details } = publicError(e); return Response.json({ error: message, details }, { status }); };
export const attachment = (body: Buffer | string, type: string, name: string) => new Response(typeof body === "string" ? body : new Uint8Array(body), {
  headers: { "Content-Type": type, "Content-Disposition": `attachment; filename="${name.replace(/[^\w. -]/g, "")}"`, "Cache-Control": "private, no-store" } });
