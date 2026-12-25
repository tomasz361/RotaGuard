import { currentUser, homeFor } from "@/server/auth";
import { loadPack, packPdf, packZip } from "@/server/audit";
import { db } from "@/server/db";
import { AppError, notFound } from "@/server/errors";
import { attachment, fail } from "@/server/http";

export async function GET(_: Request, { params }: { params: Promise<{ homeId: string; packId: string; format: string }> }) {
  try {
    const p = await params, user = await currentUser();
    if (!user) throw new AppError(401, "Please sign in again.");
    const home = await homeFor(user, p.homeId);
    if (!/^[0-9a-f-]{36}$/i.test(p.packId)) throw notFound("That audit pack");
    const pack = await loadPack(await db(), home.id, p.packId);
    const name = `${home.name} audit pack ${pack.from_week} to ${pack.to_week}`;
    if (p.format === "pdf") return attachment(await packPdf(pack), "application/pdf", `${name}.pdf`);
    if (p.format === "csv") return attachment(packZip(pack), "application/zip", `${name} CSV.zip`);
    throw notFound("That format");
  } catch (e) { return fail(e); }
}
