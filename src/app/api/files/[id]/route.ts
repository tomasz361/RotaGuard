import { currentUser } from "@/server/auth";
import { db } from "@/server/db";
import { AppError, notFound } from "@/server/errors";
import { fail } from "@/server/http";
import { getFile } from "@/server/integrations";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await currentUser(), { id } = await params;
    if (!user) throw new AppError(401, "Please sign in again.");
    const [f] = /^[0-9a-f-]{36}$/i.test(id) ? await (await db()).q("select d.* from documents d join homes h on h.id=d.home_id where d.id=$1 and h.org_id=$2", [id, user.orgId]) : [];
    if (!f) throw notFound("That document");
    const r = await getFile(f.storage_key, f.filename);
    if ("url" in r) return Response.redirect(r.url, 302);
    return new Response(new Uint8Array(r.body), { headers: { "Content-Type": f.content_type, "Content-Disposition": `inline; filename="${f.filename.replace(/[^\w. -]/g, "_")}"`, "Cache-Control": "private, no-store", "Content-Security-Policy": "sandbox" } });
  } catch (e) { return fail(e); }
}
