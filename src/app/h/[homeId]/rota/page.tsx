import { homePage } from "@/server/page";
import { assess, loadWeek, snapshotIsStale } from "@/server/week";
import { addDays, isDate, mondayOf, shiftInstants, ukToday, weekDates } from "@/domain/time";
import { RotaBoard } from "./board";

export const metadata = { title: "Weekly rota" };
export default async function Page({ params, searchParams }: { params: Promise<{ homeId: string }>; searchParams: Promise<{ week?: string }> }) {
  const { home, d, canEdit, user } = await homePage(params);
  const q = (await searchParams).week, today = ukToday(), week = mondayOf(q && isDate(q) ? q : today);
  const w = await loadWeek(d, home.id, week), a = assess(w), now = new Date();
  const [state] = await d.q("select r.dirty, p.version, p.published_at, p.published_name from rota_weeks r left join latest_publications p on p.home_id=r.home_id and p.week_start=r.week_start where r.home_id=$1 and r.week_start=$2", [home.id, week]);
  const stale = await snapshotIsStale(d, w, a.findings, today);
  const staff = new Map(w.staff.map((s) => [s.id, s])), published = !!state?.version;
  return <RotaBoard key={week} homeId={home.id} week={week} today={today} dates={weekDates(week)} canEdit={canEdit} userName={user.name}
    status={{ version: state?.version ?? 0, dirty: (state?.dirty ?? false) || stale, at: state?.published_at ? new Date(state.published_at).toISOString() : null, by: state?.published_name ?? null }}
    units={w.units} templates={w.templates.map((t) => ({ id: t.id, name: t.name, kind: t.kind, start: t.start_min, end: t.end_min }))}
    shifts={w.rows.map((r) => ({ id: r.id, unitId: r.unit_id, templateId: r.template_id, date: r.shift_date, staffId: r.staff_id, name: r.staff_id ? staff.get(r.staff_id)!.name : r.agency_worker, role: r.staff_id ? staff.get(r.staff_id)!.role : r.agency_role, agency: r.agency_name, start: r.start_min, end: r.end_min,
      locked: published && shiftInstants(r.shift_date, r.start_min, r.end_min).start <= now }))}
    staff={w.staff.filter((s) => s.startDate <= addDays(week, 6) && (!s.leaveDate || s.leaveDate >= week)).map((s) => ({ id: s.id, name: s.name, role: s.role, bank: s.employmentType === "bank", unitId: s.unitId, contracted: s.contractedMinutes, minutes: a.staffWeek[s.id].minutes, average: a.staffWeek[s.id].averageMinutes, leave: w.input.leave.some((l) => l.staffId === s.id && l.to >= week && l.from <= addDays(week, 6)) }))}
    coverage={a.coverage} findings={a.findings.map(({ override, ...f }) => ({ ...f, override: override ? { by: override.signed_name, reason: override.reason_code, note: override.mitigation } : null }))} />;
}
