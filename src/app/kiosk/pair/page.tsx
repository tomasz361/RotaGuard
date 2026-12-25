import { Pair } from "../screen";
export const metadata = { title: "Link this device", referrer: "no-referrer" as const };
export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) { return <Pair token={(await searchParams).token ?? ""} />; }
