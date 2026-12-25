import { runAction } from "@/server/actions";
import { AppError } from "@/server/errors";
import { assertSameOrigin, fail } from "@/server/http";

export async function POST(req: Request, { params }: { params: Promise<{ action: string }> }) {
  try {
    assertSameOrigin(req);
    if (!req.headers.get("content-type")?.startsWith("application/json")) throw new AppError(415, "Send JSON.");
    const body = await req.json().catch(() => { throw new AppError(400, "That request couldn't be read."); });
    return Response.json(await runAction((await params).action, body));
  } catch (e) { return fail(e); }
}
