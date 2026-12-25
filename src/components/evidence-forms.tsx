"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ActionForm, Field, Modal, api, useAction, useToast } from "./ui";
import { fmtDay, hours } from "@/domain/time";

export function CloseOverride(p: { homeId: string; overrideId: string }) {
  const [open, setOpen] = useState(false);
  return <><button className="btn ghost small" style={{ marginTop: ".3rem" }} onClick={() => setOpen(true)}>Record follow-up</button><Modal title="Record follow-up" open={open} onClose={() => setOpen(false)}><ActionForm action="closeOverride" extra={p} submit="Close override" ok="Follow-up recorded." onDone={() => setOpen(false)}><Field label="What was done?" hint="For example, when compensatory rest was taken. This is signed with your name and can't be changed later."><textarea name="note" required minLength={3} /></Field></ActionForm></Modal></>;
}
export interface RecRow { id: string; person: string; staffId: string | null; role: string; unit: string; kind: string; planned: string; start: string; end: string; brk: number; minutes: number; ended: boolean; clockIn: string | null; clockOut: string | null; outcome: string | null; actual: string; signedBy: string; revision: number; note: string; cover: string }
export function Reconcile({ homeId, date, rows, bank, canEdit }: { homeId: string; date: string; rows: RecRow[]; bank: { id: string; name: string }[]; canEdit: boolean }) {
  const { run, busy } = useAction(), [edit, setEdit] = useState<RecRow | null>(null), [outcome, setOutcome] = useState("worked"), [cover, setCover] = useState("none");
  const ready = rows.filter((r) => !r.outcome && r.ended);
  // Clocked times are used as they are when both exist; otherwise the planned time stands.
  const bulk = () => run("signOff", { homeId, items: ready.map((r) => ({ shiftId: r.id, outcome: "worked", ...(r.clockIn && r.clockOut ? { start: r.clockIn, end: r.clockOut } : {}) })) }, { ok: (r) => `${r.signed} shifts signed off.` });
  const start = (r: RecRow) => { setEdit(r); setOutcome(r.outcome ?? "worked"); setCover("none"); };
  const LABEL: Record<string, string> = { worked: "Worked", sickness: "Sickness", no_show: "Did not attend", cancelled: "Cancelled" };
  return <><div className="row spread" style={{ marginBottom: ".75rem" }}><h2>{fmtDay(date)}</h2>{canEdit && ready.length > 0 && <button className="btn" disabled={busy} onClick={bulk}>Sign off {ready.length} as worked</button>}</div>
    {ready.length > 0 && canEdit && <p><small>Record sickness and absence first. The rest can then be signed off together, using clocked times where there is a clock-in and clock-out.</small></p>}
    <div className="scroll"><table><thead><tr><th>Person</th><th>Shift</th><th>Planned</th><th>Clocked</th><th>Outcome</th><th>Signed</th><th /></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td>{r.person}<br /><small>{r.role}</small></td><td>{r.unit}<br /><small>{r.kind}</small></td><td className="nowrap">{r.planned}<br /><small>{hours(r.minutes)}h paid</small></td><td className="nowrap">{r.clockIn ? `${r.clockIn} to ${r.clockOut ?? "still in"}` : <span className="muted">No clock-in</span>}</td>
      <td>{r.outcome ? <><span className={`tag ${r.outcome === "worked" ? "green" : "amber"}`}>{LABEL[r.outcome]}</span> {r.actual}{r.cover && <><br /><small>Cover: {r.cover}</small></>}{r.note && <><br /><small>{r.note}</small></>}</> : r.ended ? <span className="tag amber">To sign off</span> : <span className="tag">Not finished</span>}</td><td>{r.signedBy && <small>{r.signedBy}{r.revision > 1 ? ` (revision ${r.revision})` : ""}</small>}</td>
      <td>{canEdit && <button className="btn ghost small" onClick={() => start(r)}>{r.outcome ? "Correct" : "Record"}</button>}</td></tr>)}</tbody></table></div>
    {edit && <Modal title={`${edit.person}, ${fmtDay(date)}`} open onClose={() => setEdit(null)}><p>Planned {edit.planned} on {edit.unit}.{edit.outcome && " Your correction is added as a new signed revision. The original stays on record."}</p>
      <ActionForm action="signOff" submit="Sign off" ok="Shift signed off." onDone={() => setEdit(null)} map={(f) => ({ homeId, items: [{ shiftId: edit.id, outcome, note: f.note, ...(outcome === "worked" ? { start: f.start, end: f.end, breakMin: f.breakMin } : { coverType: cover, coverStaffId: f.coverStaffId || null, coverName: f.coverName, coverAgency: f.coverAgency, ...(cover !== "none" ? { coverMinutes: Math.round(Number(f.coverHours) * 60) } : {}) }) }] })}>
        <Field label="What happened?"><select value={outcome} onChange={(e) => setOutcome(e.target.value)}>{Object.entries(LABEL).filter(([k]) => k !== "worked" || edit.ended).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        {outcome === "worked" ? <div className="grid2"><Field label="Started"><input type="time" name="start" required defaultValue={edit.clockIn ?? edit.start} /></Field><Field label="Finished"><input type="time" name="end" required defaultValue={edit.clockOut ?? edit.end} /></Field><Field label="Unpaid break (minutes)"><input type="number" name="breakMin" min="0" max="240" defaultValue={edit.brk} required /></Field></div>
          : <><Field label="Who covered?"><select value={cover} onChange={(e) => setCover(e.target.value)}><option value="none">Nobody</option><option value="bank">Our own staff</option><option value="agency">Agency</option></select></Field>
            {cover === "bank" && <Field label="Staff member"><select name="coverStaffId" required defaultValue=""><option value="" disabled>Choose</option>{bank.filter((b) => b.id !== edit.staffId).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>}
            {cover === "agency" && <div className="grid2"><Field label="Agency"><input name="coverAgency" required /></Field><Field label="Worker's name"><input name="coverName" required /></Field></div>}
            {cover !== "none" && <Field label="Hours covered"><input type="number" name="coverHours" min="0.25" max="16" step="0.25" required defaultValue={edit.minutes / 60} /></Field>}</>}
        <Field label="Note" hint={outcome === "worked" ? "Optional" : "Required"}><textarea name="note" required={outcome !== "worked"} maxLength={500} /></Field></ActionForm></Modal>}</>;
}
export function PackForm({ homeId, weeks, from, to }: { homeId: string; weeks: { value: string; label: string }[]; from: string; to: string }) {
  const router = useRouter(), toast = useToast(), [step, setStep] = useState(""), [a, setA] = useState(from), [b, setB] = useState(to);
  const go = async () => {
    try {
      setStep("Building the pack from frozen records...");
      const { packId } = await api("generatePack", { homeId, from: a, to: b });
      setStep("Writing the summary...");
      await api("writeSummary", { homeId, packId }).catch(() => toast("The pack is ready, but its summary couldn't be written.", "bad"));
      router.push(`/h/${homeId}/audit/${packId}`);
    } catch (e) { toast((e as Error).message, "bad"); setStep(""); }
  };
  return <><div className="grid2" style={{ maxWidth: 620 }}><Field label="First week"><select value={a} onChange={(e) => setA(e.target.value)}>{weeks.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}</select></Field><Field label="Last week"><select value={b} onChange={(e) => setB(e.target.value)}>{weeks.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}</select></Field></div><div className="row" style={{ marginTop: "1rem" }}><button className="btn" disabled={!!step} onClick={go}>Create audit pack</button><span role="status">{step}</span></div></>;
}
export function WriteSummary(p: { homeId: string; packId: string }) { const { run, busy } = useAction(); return <button className="btn ghost small" disabled={busy} onClick={() => run("writeSummary", p)}>{busy ? "Writing..." : "Write summary"}</button>; }
