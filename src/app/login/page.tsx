import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "@/server/auth";
import { LoginForm } from "@/components/auth-forms";
import { Site } from "@/components/site";
export const metadata = { title: "Sign in" };
export default async function Page() {
  if (await currentUser()) redirect("/start");
  return <Site><main className="gate"><div className="panel"><div className="center"><h1>Welcome back</h1><p className="muted">Sign in to your care home</p></div><LoginForm /><p className="center">New to RotaGuard? <Link href="/signup">Start a free pilot</Link></p></div></main></Site>;
}
