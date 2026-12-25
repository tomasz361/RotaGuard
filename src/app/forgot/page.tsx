import Link from "next/link";
import { Brand } from "@/components/brand";
import { ForgotForm } from "@/components/auth-forms";
export const metadata = { title: "Reset your password" };
export default function Page() { return <main className="gate"><div className="panel"><Brand /><h1>Reset your password</h1><ForgotForm /><p style={{ marginTop: "1rem" }}><Link href="/login">Back to sign in</Link></p></div></main>; }
