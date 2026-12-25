"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type DragEvent } from "react";
import { Icon } from "@/components/icons";
import { ActionForm, api, Check, ConfirmButton, Field, Modal, useAction, useToast } from "@/components/ui";
import { addDays, fmtDate, fmtDay, fmtStamp, hhmm, hours } from "@/domain/time";
import { CARE_ROLES, KIND_LABEL, REASON_CODES, ROLE_LABEL, ROLE_SHORT, ROLES, RULE_LABEL, type Coverage, type Finding, type Role, type ShiftKind } from "@/domain/types";

interface Shift { id: string; unitId: string; templateId: string; date: string; staffId: string | null; name: string; role: Role; agency: string | null; start: number; end: number; locked: boolean }
interface Person { id: string; name: string; role: Role; bank: boolean; unitId: string | null; contracted: number; minutes: number; average: number; leave: boolean }
type F = Finding & { override: { by: string; reason: string; note: string } | null };
interface Tpl { id: string; name: string; kind: ShiftKind; start: number; end: number }
interface Slot { unitId: string; templateId: string; date: string }
interface Props { homeId: string; week: string; today: string; dates: string[]; canEdit: boolean; userName: string; status: { version: number; dirty: boolean; at: string | null; by: string | null }; units: { id: string; name: string }[]; templates: Tpl[]; shifts: Shift[]; staff: Person[]; coverage: Coverage[]; findings: F[] }

/** "Victoria L." fits a day column; the full name is in the tooltip and the shift's own window. */
const short = (name: string) => { const [first, ...rest] = name.split(" "); return rest.length ? `${first} ${rest[rest.length - 1][0]}.` : first; };

export function RotaBoard(p: Props) {
  const router = useRouter(), toast = useToast(), { run, busy } = useAction();
  const [over, setOver] = useState(""), [slot, setSlot] = useState<Slot | null>(null), [open, setOpen] = useState<Shift | null>(null);
  const [rail, setRail] = useState<"staff" | "warnings">("staff"), [search, setSearch] = useState(""), [role, setRole] = useState<"" | Role>(""), [unit, setUnit] = useState("");
  const [signing, setSigning] = useState<F[] | null>(null), [blocked, setBlocked] = useState<Pick<F, "message" | "fingerprint" | "overridable">[] | null>(null);
  const published = p.status.version > 0, blockers = p.findings.filter((f) => f.severity === "red" && !f.override), todo = p.findings.filter((f) => !f.override);
  const cov = useMemo(() => new Map(p.coverage.map((c) => [`${c.unitId}|${c.date}|${c.kind}`, c])), [p.coverage]);
  const cells = useMemo(() => Map.groupBy(p.shifts, (s) => `${s.unitId}|${s.date}|${s.templateId}`), [p.shifts]);
  const flags = useMemo(() => { const m = new Map<string, F[]>(); for (const f of p.findings) if (!f.override) for (const s of f.shiftIds) m.set(s, [...(m.get(s) ?? []), f]); return m; }, [p.findings]);

  const report = (r: { warnings: Finding[] } | null, done: string) => {
    if (!r) return;
    const red = r.warnings.filter((w) => w.severity === "red");
    if (r.warnings.length) toast(`${done} ${red.length ? "Red" : "Amber"} warning: ${(red[0] ?? r.warnings[0]).message}${r.warnings.length > 1 ? ` And ${r.warnings.length - 1} more.` : ""}`, red.length ? "bad" : "ok");
    else toast(done);
  };
  const place = async (s: Slot, body: object) => report(await run("assignShift", { homeId: p.homeId, weekStart: p.week, ...s, ...body }), "Shift added.");
  const move = async (shiftId: string, s: Slot) => report(await run("moveShift", { homeId: p.homeId, weekStart: p.week, shiftId, ...s }), "Shift moved.");
  const drop = (e: DragEvent, s: Slot) => {
    e.preventDefault(); setOver("");
    if (busy) return;
    const [kind, id] = e.dataTransfer.getData("text/plain").split(":");
    if (kind === "staff") void place(s, { staffId: id });
    if (kind === "shift") { const from = p.shifts.find((x) => x.id === id); if (from && (from.unitId !== s.unitId || from.date !== s.date || from.templateId !== s.templateId)) void move(id, s); }
  };
  // The server decides whether the rota can go out: this page may be a moment behind it, or behind a colleague's change.
  const publish = async () => {
    await run("publishWeek", { homeId: p.homeId, weekStart: p.week }, { ok: (r) => `Published version ${r.version}. ${r.shifts} shifts and ${r.staff} staff records are now frozen as evidence.`,
      onError: (e) => { if (!e.details?.blockers) return false; setBlocked(e.details.blockers); setRail("warnings"); return true; } });
  };
  const people = p.staff.filter((s) => (!role || s.role === role) && s.name.toLowerCase().includes(search.toLowerCase())).sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || Number(a.bank) - Number(b.bank) || a.name.localeCompare(b.name));
  const need = p.coverage.reduce((n, c) => n + c.required, 0), filled = p.coverage.reduce((n, c) => n + Math.min(c.assigned, c.required), 0), planned = p.coverage.reduce((n, c) => n + c.assignedMinutes, 0), assessed = p.coverage.reduce((n, c) => n + c.requiredMinutes, 0), ambers = todo.length - blockers.length;
  const go = (w: string) => router.push(`/h/${p.homeId}/rota?week=${w}`);

  return <>
    <div className="head"><div><h1>Week of {fmtDate(p.week)}</h1>
      <p>{!published ? <span className="tag amber">Draft</span> : p.status.dirty ? <span className="tag amber">Changed since version {p.status.version}</span> : <span className="tag green">Published, version {p.status.version}</span>}{" "}
        {published && `Last published ${fmtStamp(new Date(p.status.at!))} by ${p.status.by}. `}{blockers.length ? `${blockers.length} red ${blockers.length === 1 ? "warning blocks" : "warnings block"} publishing.` : p.shifts.length ? "No red warnings are blocking publishing." : ""}</p></div>
      <div className="row">
        <div className="group"><button className="btn ghost" onClick={() => go(addDays(p.week, -7))} aria-label="Previous week"><Icon name="left" /></button><button className="btn ghost" onClick={() => go(p.today)}>This week</button><button className="btn ghost" onClick={() => go(addDays(p.week, 7))} aria-label="Next week"><Icon name="right" /></button></div>
        {p.canEdit && !published && !p.shifts.length && <button className="btn ghost" disabled={busy} onClick={() => run("copyWeek", { homeId: p.homeId, weekStart: p.week }, { ok: (r) => `${r.copied} shifts copied from the previous week.` })}>Copy previous week</button>}
        {p.canEdit && !published && p.shifts.length > 0 && <ConfirmButton className="btn ghost" label="Clear week" question={`This removes all ${p.shifts.length} shifts from this draft. It can't be undone.`} action="clearWeek" body={{ homeId: p.homeId, weekStart: p.week }} ok="Draft cleared." />}
        <button className="btn ghost" onClick={() => window.print()}><Icon name="print" />Print</button>
        {p.canEdit && <button className="btn" disabled={busy || !p.shifts.length || (published && !p.status.dirty)} onClick={publish}>{published ? "Publish changes" : "Publish rota"}</button>}
      </div></div>
    <section className="stats" aria-label="This week at a glance">
      <div><b>{filled} of {need}</b><small>care places filled</small><div className={`meter ${filled < need ? "amber" : ""}`} aria-hidden="true"><i style={{ width: `${need ? (filled / need) * 100 : 0}%` }} /></div></div>
      <div><b className={blockers.length ? "bad" : ""}>{blockers.length}</b><small>red, blocking publishing</small></div>
      <div><b className={ambers ? "mid" : ""}>{ambers}</b><small>amber, for your attention</small></div>
      <div><b>{hours(planned, 0)}h</b><small>{assessed ? `rostered, ${hours(assessed, 0)}h assessed need` : "of care rostered"}</small></div>
    </section>
    <div className="rota-wrap">
      <div className="rota" aria-busy={busy}><table><thead><tr><th><select aria-label="Show unit" value={unit} onChange={(e) => setUnit(e.target.value)} ><option value="">All</option>{p.units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></th>{p.dates.map((d) => <th key={d} className={d === p.today ? "today" : ""}>{fmtDay(d).split(" ")[0]}<b>{fmtDay(d).slice(4)}</b></th>)}</tr></thead>
        {p.units.filter((u) => !unit || u.id === unit).map((u) => <tbody key={u.id}><tr className="unit"><th colSpan={8}><span>{u.name}</span></th></tr>
          {p.templates.map((t, ti) => <tr key={t.id}><th className={`k-${t.kind}`}>{t.name}<small>{hhmm(t.start)} to {hhmm(t.end)}</small></th>
            {p.dates.map((d) => {
              const key = `${u.id}|${d}|${t.id}`, list = (cells.get(key) ?? []).filter((s) => !role || s.role === role), s: Slot = { unitId: u.id, templateId: t.id, date: d };
              // The count covers the whole shift type, so it is shown once, on that type's first row.
              const c = p.templates.findIndex((x) => x.kind === t.kind) === ti ? cov.get(`${u.id}|${d}|${t.kind}`) : undefined;
              const missing = c && [c.assigned < c.required && `${c.required - c.assigned} short`, c.rn < c.minRn && "no nurse", c.medSenior < c.minMedSenior && "no medication-competent senior"].filter(Boolean).join(", ");
              const signed = c && missing && !p.findings.some((f) => f.unitId === u.id && f.date === d && f.kind === t.kind && !f.staffId && f.severity === "red" && !f.override);
              return <td key={d} className={d === p.today ? "today" : ""}><div className={`cell ${over === key ? "over" : ""}`} data-cell={`${u.name}|${d}|${t.name}`} onDragOver={(e) => { if (p.canEdit) { e.preventDefault(); if (over !== key) setOver(key); } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(""); }} onDrop={(e) => drop(e, s)}>
                <div className="top">{c && c.required > 0 ? <span className={`count ${signed ? "covered" : missing ? "red" : c.assignedMinutes < c.requiredMinutes ? "amber" : ""}`} title={`${c.assigned} of ${c.required} care staff. ${hours(c.assignedMinutes)}h rostered, ${hours(c.requiredMinutes)}h assessed need. ${c.minRn ? `Nurses ${c.rn} of ${c.minRn}. ` : ""}${c.minMedSenior ? `Medication-competent seniors ${c.medSenior} of ${c.minMedSenior}.` : ""}${missing ? ` Problem: ${missing}.` : ""}${signed ? " Signed override in place." : ""}`}>{c.assigned}/{c.required}{c.rn < c.minRn ? " no RN" : c.medSenior < c.minMedSenior ? " no med" : ""}</span> : <span />}
                  {p.canEdit && <button className="add" onClick={() => setSlot(s)} aria-label={`Add to ${u.name} ${t.name} ${fmtDay(d)}`}><Icon name="plus" /></button>}</div>
                {list.map((x) => { const f = flags.get(x.id) ?? [], tone = f.some((y) => y.severity === "red") ? "red" : f.length ? "amber" : ""; return <button key={x.id} className={`chip ${tone} ${x.agency ? "agency" : ""}`} draggable={p.canEdit && !x.locked} onDragStart={(e) => { e.dataTransfer.setData("text/plain", `shift:${x.id}`); e.dataTransfer.effectAllowed = "move"; }} onClick={() => setOpen(x)} title={[`${x.name}, ${ROLE_LABEL[x.role]}${x.agency ? `, ${x.agency}` : ""}`, ...f.map((y) => y.message)].join("\n")}><span className={`r ${x.role}`}>{ROLE_SHORT[x.role]}</span><span className="n">{x.agency ? x.name : short(x.name)}</span>{tone && <Icon name="alert" />}</button>; })}
              </div></td>;
            })}</tr>)}</tbody>)}
      </table></div>
      <aside className="rail"><div className="tabs" role="tablist"><button role="tab" aria-selected={rail === "staff"} onClick={() => setRail("staff")}>Staff</button><button role="tab" aria-selected={rail === "warnings"} onClick={() => setRail("warnings")}>Warnings ({todo.length})</button></div>
        {rail === "staff" ? <><div className="row" style={{ marginBottom: ".6rem", flexWrap: "nowrap" }}><input type="search" placeholder="Find staff" aria-label="Find staff" value={search} onChange={(e) => setSearch(e.target.value)} /><select aria-label="Filter by role" value={role} onChange={(e) => setRole(e.target.value as Role)}><option value="">All roles</option>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></div>
          <p><small>{p.canEdit ? "Drag a name onto a shift, or press + on the shift." : "Hours planned this week against contract."}</small></p>
          {people.map((s) => <div key={s.id} className="person" draggable={p.canEdit} data-staff={s.name} onDragStart={(e) => { e.dataTransfer.setData("text/plain", `staff:${s.id}`); e.dataTransfer.effectAllowed = "copy"; }} title={`${ROLE_LABEL[s.role]}. 17-week average ${hours(s.average)}h.`}><span className={`r ${s.role}`}>{ROLE_SHORT[s.role]}</span><span className="n">{s.name}</span>{s.leave && <span className="tag amber">Leave</span>}<small className={!s.bank && s.minutes > s.contracted ? "full" : ""}>{hours(s.minutes)}{s.bank ? "h bank" : `/${hours(s.contracted)}h`}</small></div>)}
          {!people.length && <p className="empty">No staff match.</p>}</>
          : <Warnings all={p.findings} canEdit={p.canEdit} onSign={(f) => setSigning(f)} />}
      </aside>
    </div>
    <div className="legend" style={{ marginTop: ".75rem" }}>{ROLES.map((r) => <span key={r}><span className={`r ${r}`}>{ROLE_SHORT[r]}</span> {ROLE_LABEL[r]}</span>)}<span>Dashed border: agency</span><span>3/4: rostered / required care staff</span></div>

    <Modal title="This rota can't be published yet" open={!!blocked} onClose={() => setBlocked(null)}><p>{blocked?.length} red {blocked?.length === 1 ? "warning" : "warnings"} must be fixed, or signed off with a reason and mitigation, first.</p>
      <ul className="list">{blocked?.slice(0, 6).map((b) => <li key={b.fingerprint}><span>{b.message}</span>{!b.overridable && <span className="tag red">Must be fixed</span>}</li>)}</ul>{blocked && blocked.length > 6 && <p className="muted">And {blocked.length - 6} more in the Warnings list.</p>}
      <div className="form-actions"><button className="btn" onClick={() => setBlocked(null)}>Review warnings</button></div></Modal>
    {signing && <SignModal p={p} items={signing} onClose={() => setSigning(null)} />}
    {slot && <AssignModal p={p} slot={slot} onClose={() => setSlot(null)} onPlace={async (b) => { setSlot(null); await place(slot, b); }} />}
    {open && <ShiftModal p={p} shift={open} flags={flags.get(open.id) ?? []} onClose={() => setOpen(null)} onMove={async (s) => { setOpen(null); await move(open.id, s); }} onRemove={async () => { setOpen(null); report(await run("removeShift", { homeId: p.homeId, shiftId: open.id }), "Shift removed."); }} />}
  </>;
}

function Warnings({ all, canEdit, onSign }: { all: F[]; canEdit: boolean; onSign: (f: F[]) => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const open = all.filter((f) => !f.override), done = all.filter((f) => f.override), chosen = open.filter((f) => picked.includes(f.fingerprint));
  if (!all.length) return <p className="empty">No warnings. Every check has passed for this week.</p>;
  return <>{canEdit && <div className="row" style={{ marginBottom: ".6rem" }}><button className="btn small" disabled={!chosen.length} onClick={() => onSign(chosen)}>Override {chosen.length || "selected"}</button></div>}
    {open.map((f) => <div key={f.fingerprint} className={`warn ${f.severity}`}>{canEdit && f.overridable ? <Check checked={picked.includes(f.fingerprint)} onChange={(v) => setPicked((x) => (v ? [...x, f.fingerprint] : x.filter((y) => y !== f.fingerprint)))} label={<Text f={f} />} /> : <Text f={f} />}</div>)}
    {done.length > 0 && <h3 style={{ margin: "1rem 0 .5rem" }}>Overridden</h3>}{done.map((f) => <div key={f.fingerprint} className="warn done"><Text f={f} /><small>Signed by {f.override!.by}: {REASON_CODES[f.override!.reason as keyof typeof REASON_CODES]}</small></div>)}</>;
}
const Text = ({ f }: { f: F }) => <span><b>{f.severity === "red" ? "Red" : "Amber"}: {RULE_LABEL[f.rule]}</b><p>{f.message}</p><small>{f.reference}{f.overridable ? "" : ". Can't be overridden: change the rota."}</small></span>;

function SignModal({ p, items, onClose }: { p: Props; items: F[]; onClose: () => void }) {
  return <Modal title={items.length === 1 ? "Override this warning" : `Override ${items.length} warnings`} open onClose={onClose} wide>
    {items.map((f) => <div key={f.fingerprint} className={`warn ${f.severity}`}><Text f={f} /></div>)}
    <ActionForm action="signOverride" submit="Sign override" danger ok="Override signed and logged." onDone={onClose} extra={{ homeId: p.homeId, weekStart: p.week, fingerprints: items.map((f) => f.fingerprint) }} map={(f) => ({ ...f, confirm: f.confirm === "on" })}>
      <div className="grid2"><Field label="Reason"><select name="reasonCode" required defaultValue=""><option value="" disabled>Choose a reason</option>{Object.entries(REASON_CODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Follow up by"><input type="date" name="mitigationDue" required defaultValue={addDays(p.week, 6)} /></Field></div>
      <Field label="Mitigation or compensatory rest" hint="What makes this safe? For short rest, say when the missed rest will be given. Avoid naming residents."><textarea name="mitigation" required minLength={10} maxLength={1000} /></Field>
      <Field label="Type your full name to sign" hint={`Signing as ${p.userName}. The date and time are recorded automatically.`}><input name="signedName" required autoComplete="off" /></Field>
      <Check name="confirm" label="I have reviewed the risk and authorise this override. I understand it can't be edited or deleted." />
    </ActionForm></Modal>;
}

interface Candidate { id: string; name: string; role: Role; employmentType: string; sameUnit: boolean; weekMinutes: number; contractedMinutes: number; averageMinutes: number; hasEmail: boolean; ambers: string[] }
function AssignModal({ p, slot, onClose, onPlace }: { p: Props; slot: Slot; onClose: () => void; onPlace: (b: object) => void }) {
  const [tab, setTab] = useState<"cover" | "staff" | "agency">("staff"), [list, setList] = useState<Candidate[] | null>(null), [err, setErr] = useState(""), [offer, setOffer] = useState<string[]>([]), [q, setQ] = useState("");
  const { run, busy } = useAction(), t = p.templates.find((x) => x.id === slot.templateId)!, body = { homeId: p.homeId, weekStart: p.week, ...slot };
  const cover = async () => { setTab("cover"); if (!list) try { setList(await api<Candidate[]>("findCover", body)); } catch (e) { setErr((e as Error).message); } };
  return <Modal title={`${p.units.find((u) => u.id === slot.unitId)!.name}, ${fmtDay(slot.date)} ${t.name.toLowerCase()}`} open onClose={onClose}>
    <div className="tabs" role="tablist"><button role="tab" aria-selected={tab === "staff"} onClick={() => setTab("staff")}>All staff</button><button role="tab" aria-selected={tab === "cover"} onClick={cover}>Find cover</button><button role="tab" aria-selected={tab === "agency"} onClick={() => setTab("agency")}>Agency</button></div>
    {tab === "staff" && <><Field label="Find staff"><input type="search" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></Field><ul className="list" style={{ maxHeight: 340, overflow: "auto", marginTop: ".5rem" }}>{p.staff.filter((s) => s.name.toLowerCase().includes(q.toLowerCase())).map((s) => <li key={s.id}><span><span className={`r ${s.role}`}>{ROLE_SHORT[s.role]}</span> {s.name} <small>{hours(s.minutes)}h planned{s.leave ? ", leave this week" : ""}</small></span><button className="btn small ghost" onClick={() => onPlace({ staffId: s.id })}>Add</button></li>)}</ul></>}
    {tab === "cover" && (err ? <p className="form-error">{err}</p> : !list ? <p>Checking rest, hours, registrations and training...</p> : !list.length ? <p className="empty">Nobody can take this shift without a red warning. Try agency cover.</p> : <><p><small>These people can take the shift with no red warning. Tick names to email them an offer before you book agency.</small></p>
      <ul className="list">{list.map((c) => <li key={c.id}><Check checked={offer.includes(c.id)} onChange={(v) => setOffer((o) => (v ? [...o, c.id] : o.filter((x) => x !== c.id)))} label={<><span className={`r ${c.role}`}>{ROLE_SHORT[c.role]}</span> <b>{c.name}</b>{c.employmentType === "bank" ? " (bank)" : ""}<br /><small>{hours(c.weekMinutes)}h this week with this shift, average {hours(c.averageMinutes)}h{c.sameUnit ? ", usual unit" : ""}{c.ambers.length ? `. Amber: ${c.ambers[0]}` : ""}</small></>} /><button className="btn small" onClick={() => onPlace({ staffId: c.id })}>Add</button></li>)}</ul>
      <div className="form-actions"><button className="btn ghost" disabled={!offer.length || busy} onClick={async () => { const r = await run("offerShift", { ...body, staffIds: offer }, { refresh: false, ok: (x) => (x.sent ? `${x.sent} shift ${x.sent === 1 ? "offer" : "offers"} emailed.` : x.logged ? `${x.logged} ${x.logged === 1 ? "offer" : "offers"} recorded. Email isn't connected on this installation, so nothing was sent.` : x.duplicate ? "Those people have already been offered this shift." : "No offers could be sent.") }); if (r) setOffer([]); }}>Email shift offer</button></div></>)}
    {tab === "agency" && <form className="form" onSubmit={(e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget)); onPlace({ agency: { name: f.name, worker: f.worker, role: f.role, pin: f.pin, medCompetent: f.medCompetent === "on" } }); }}>
      <div className="grid2"><Field label="Agency"><input name="name" required minLength={2} /></Field><Field label="Worker's name"><input name="worker" required minLength={2} /></Field><Field label="Role"><select name="role" defaultValue="care_assistant">{CARE_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></Field><Field label="NMC PIN" hint="Needed for nurses"><input name="pin" /></Field></div>
      <Check name="medCompetent" label="The agency has confirmed current medication competence" /><div className="form-actions"><button className="btn">Book agency worker</button></div></form>}
  </Modal>;
}
function ShiftModal({ p, shift, flags, onClose, onMove, onRemove }: { p: Props; shift: Shift; flags: F[]; onClose: () => void; onMove: (s: Slot) => void; onRemove: () => void }) {
  return <Modal title={shift.name} open onClose={onClose}><p>{ROLE_LABEL[shift.role]}{shift.agency ? ` from ${shift.agency}` : ""}. {fmtDay(shift.date)}, {hhmm(shift.start)} to {hhmm(shift.end)}.{shift.staffId && <> <Link href={`/h/${p.homeId}/staff/${shift.staffId}`}>Open staff record</Link></>}</p>
    {flags.map((f) => <div key={f.fingerprint} className={`warn ${f.severity}`}><Text f={f} /></div>)}
    {shift.locked ? <p className="banner">This shift has started. Record what happened in <Link href={`/h/${p.homeId}/reconcile?date=${shift.date}`}>Planned vs actual</Link>.</p> : p.canEdit && <form className="form" onSubmit={(e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget)); onMove(f as unknown as Slot); }}>
      <div className="grid2"><Field label="Unit"><select name="unitId" defaultValue={shift.unitId}>{p.units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field><Field label="Day"><select name="date" defaultValue={shift.date}>{p.dates.map((d) => <option key={d} value={d}>{fmtDay(d)}</option>)}</select></Field><Field label="Shift"><select name="templateId" defaultValue={shift.templateId}>{p.templates.map((t) => <option key={t.id} value={t.id}>{t.name}, {KIND_LABEL[t.kind].toLowerCase()}</option>)}</select></Field></div>
      <div className="form-actions"><button type="button" className="btn danger" onClick={onRemove}>Remove shift</button><button className="btn">Move shift</button></div></form>}
  </Modal>;
}
