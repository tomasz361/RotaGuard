import { kioskHome } from "@/server/actions";
import { db } from "@/server/db";
import { PUBLISHED } from "@/server/evidence";
import { fmtTime, ukToday } from "@/domain/time";
import { Kiosk } from "./screen";

export const metadata = { title: "Clock in" };
export default async function Page() {
  const h = await kioskHome();
  if (!h) return <main className="kiosk"><h1>This device isn&apos;t linked</h1><p>Ask a manager to open Home settings, create a clock-in link and open it on this device.</p></main>;
  const d = await db(), now = new Date();
  const rows = await d.q(`select s.id,s.first_name,s.last_name,a.clock_in,x.start_at,x.unit_name from staff s
    left join attendance a on a.staff_id=s.id and a.clock_out is null and not a.needs_review
    left join lateral (select p.start_at,p.unit_name from (${PUBLISHED}) p where p.staff_id=s.id and p.start_at<$3::timestamptz+interval '3 hours' and p.end_at>$3 order by p.start_at limit 1) x on true
    where s.home_id=$1 and s.pin_hash is not null and (s.leave_date is null or s.leave_date>=$2) order by (x.start_at is null and a.clock_in is null),s.first_name,s.last_name`, [h.id, ukToday(now), now]);
  return <Kiosk home={h.name} people={rows.map((r) => ({ id: r.id, name: `${r.first_name} ${r.last_name}`, since: r.clock_in ? fmtTime(new Date(r.clock_in)) : null, due: r.start_at ? `${r.unit_name}, ${fmtTime(new Date(r.start_at))}` : null }))} />;
}
