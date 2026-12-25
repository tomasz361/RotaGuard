import { Brand } from "@/components/brand";
import { SetPasswordForm } from "@/components/auth-forms";
export const metadata = { title: "Choose a password", referrer: "no-referrer" as const };
export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) { return <main className="gate"><div className="panel"><Brand /><h1>Choose a password</h1><SetPasswordForm token={(await searchParams).token ?? ""} /></div></main>; }
