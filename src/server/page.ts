import { notFound as next404 } from "next/navigation";
import { homeFor, requireUser } from "./auth.ts";
import { AppError } from "./errors.ts";
import { db } from "./db.ts";

export async function homePage(params: Promise<{ homeId: string }>) {
  const user = await requireUser();
  try {
    const home = await homeFor(user, (await params).homeId);
    return { user, home, d: await db(), canEdit: user.role !== "viewer" && user.org.canWrite };
  } catch (e) { if (e instanceof AppError) next404(); throw e; }
}
