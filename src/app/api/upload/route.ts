import { currentUser, homeFor } from "@/server/auth";
import { db } from "@/server/db";
import { AppError, notFound } from "@/server/errors";
import { sha256 } from "@/server/crypto";
import { assertSameOrigin, fail } from "@/server/http";
import { putFile, sniffType } from "@/server/integrations";

const MB = Number(process.env.UPLOAD_MB ?? 10), MAX = MB * 1024 * 1024;
const KINDS = ["nmc", "sssc", "check", "training", "wtd", "other"];
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const user = await currentUser();
    if (!user) throw new AppError(401, "Please sign in again.");
    if (user.role === "viewer" || !user.org.canWrite) throw new AppError(403, "Your account can't add documents.");
    if (Number(req.headers.get("content-length") ?? 0) > MAX + 100_000) throw new AppError(413, `Files can be up to ${MB} MB.`);
    const form = await req.formData();
    const home = await homeFor(user, String(form.get("homeId")));
    const file = form.get("file"), kind = String(form.get("kind")), staffId = String(form.get("staffId"));
    if (!(file instanceof File) || !file.size) throw new AppError(400, "Choose a file to upload.");
    if (file.size > MAX) throw new AppError(413, `Files can be up to ${MB} MB.`);
    if (!KINDS.includes(kind)) throw new AppError(400, "Choose what the document is.");
    const body = Buffer.from(await file.arrayBuffer());
    // The type comes from the file's own bytes, not from its name or what the browser claims.
    const type = sniffType(body);
    if (!type) throw new AppError(415, "Upload a PDF, JPG or PNG file.");
    const d = await db();
    const [s] = /^[0-9a-f-]{36}$/i.test(staffId) ? await d.q("select id from staff where id=$1 and home_id=$2", [staffId, home.id]) : [];
    if (!s) throw notFound("That staff member");
    const id = crypto.randomUUID(), key = `homes/${home.id}/staff/${s.id}/${id}`;
    await putFile(key, body, type);
    await d.q("insert into documents(id,home_id,staff_id,kind,filename,content_type,size_bytes,storage_key,sha256,uploaded_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [id, home.id, s.id, kind, file.name.slice(0, 200), type, body.length, key, sha256(body), user.name]);
    return Response.json({ id });
  } catch (e) { return fail(e); }
}
