import { redirect } from "next/navigation";
import { listHomes, requireUser } from "@/server/auth";
export default async function Page() { const u = await requireUser(), h = await listHomes(u.orgId); redirect(h[0] ? `/h/${(h.find((x) => x.care_type === "nursing") ?? h[0]).id}` : "/account"); }
