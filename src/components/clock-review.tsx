"use client";
import Link from "next/link";
import { useState } from "react";
import { ActionForm, Field, Modal } from "./ui";

export interface Issue { id: string; name: string; when: string; inAt: string; outAt: string | null; linkedDate: string | null; shifts: { id: string; label: string }[] }
export function ClockReview({ homeId, issues, units, canEdit }: { homeId: string; issues: Issue[]; units: { id: string; name: string }[]; canEdit: boolean }) {
  const [edit, setEdit] = useState<Issue | null>(null), [choice, setChoice] = useState("extra");
  return <><ul className="list">{issues.map((x) => <li key={x.id}><span><b>{x.name}</b>, {x.when}<br /><small>In {x.inAt}, {x.outAt ? `out ${x.outAt}` : "never clocked out"}. {x.linkedDate ? "Enter the real finish time when you sign off the shift." : "Not on the published rota at that time."}</small></span>
    {x.linkedDate ? <Link className="btn ghost small" href={`/h/${homeId}/reconcile?date=${x.linkedDate}`}>Open shift</Link> : canEdit && <button className="btn ghost small" onClick={() => { setEdit(x); setChoice(x.shifts.length ? "link" : "extra"); }}>Check</button>}</li>)}</ul>
    {edit && <Modal title={`${edit.name}, ${edit.when}`} open onClose={() => setEdit(null)}><p>Clocked in at {edit.inAt}{edit.outAt ? ` and out at ${edit.outAt}` : " and never clocked out"}.</p>
      <ActionForm action="reviewClock" submit="Save decision" ok="Clock-in checked." onDone={() => setEdit(null)} map={(f) => ({ homeId, attendanceId: edit.id, decision: choice, note: f.note, ...(choice === "link" ? { shiftId: f.shiftId } : choice === "extra" ? { unitId: f.unitId, start: f.start, end: f.end, breakMin: f.breakMin } : {}) })}>
        <div className="choice" role="radiogroup" aria-label="What should happen?">{([["link", "It was for a rostered shift", "Attach it to that shift, then sign the shift off as usual."], ["extra", "They worked extra hours", "Signed hours go to payroll, the 17-week average and the audit pack."], ["dismiss", "No extra hours", "A mistake, or hours already counted elsewhere."]] as const).filter(([k]) => k !== "link" || edit.shifts.length).map(([k, t, s]) =>
          <label key={k}><input type="radio" name="choice" checked={choice === k} onChange={() => setChoice(k)} /><span><b>{t}</b><small>{s}</small></span></label>)}</div>
        {choice === "link" && <Field label="Shift"><select name="shiftId" required>{edit.shifts.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></Field>}
        {choice === "extra" && <div className="grid2"><Field label="Started"><input type="time" name="start" required defaultValue={edit.inAt} /></Field><Field label="Finished"><input type="time" name="end" required defaultValue={edit.outAt ?? ""} /></Field><Field label="Unpaid break (minutes)"><input type="number" name="breakMin" min="0" max="240" required defaultValue={0} /></Field><Field label="Unit"><select name="unitId"><option value="">Whole home</option>{units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field></div>}
        <Field label="Note" hint={choice === "link" ? "Optional" : "Required"}><textarea name="note" maxLength={500} minLength={choice === "link" ? undefined : 3} required={choice !== "link"} /></Field>
      </ActionForm></Modal>}</>;
}
export function VoidExtra(p: { homeId: string; workId: string }) {
  const [open, setOpen] = useState(false);
  return <><button className="link" onClick={() => setOpen(true)}>Cancel hours</button><Modal title="Cancel these hours" open={open} onClose={() => setOpen(false)}><p>The signed entry stays on file, marked as cancelled, and the clock-in goes back on the list to check.</p><ActionForm action="voidUnplanned" extra={p} submit="Cancel hours" danger ok="Hours cancelled." onDone={() => setOpen(false)}><Field label="Why?"><textarea name="note" required minLength={3} maxLength={500} /></Field></ActionForm></Modal></>;
}
