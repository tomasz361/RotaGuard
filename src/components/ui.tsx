"use client";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./icons";

export class ApiError extends Error { constructor(message: string, public status: number, public details?: any) { super(message); } }
export async function api<T = any>(action: string, body: unknown = {}): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/a/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); }
  catch { throw new ApiError("Can't reach RotaGuard. Check your connection and try again.", 0); }
  const data = await r.json().catch(() => ({ error: "Something went wrong. Please try again." }));
  if (r.status === 401 && !location.pathname.startsWith("/login") && !location.pathname.startsWith("/kiosk")) location.href = "/login";
  if (!r.ok) throw new ApiError(data.error, r.status, data.details);
  return data;
}

type Toast = { id: number; text: string; tone: "ok" | "bad" };
const ToastCtx = createContext<(text: string, tone?: "ok" | "bad") => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function Toaster({ children }: { children: ReactNode }) {
  const [list, set] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: "ok" | "bad" = "ok") => {
    const id = Date.now() + Math.random();
    set((l) => [...l.slice(-2), { id, text, tone }]);
    setTimeout(() => set((l) => l.filter((t) => t.id !== id)), tone === "bad" ? 8000 : 4000);
  }, []);
  return <ToastCtx.Provider value={push}>{children}
    <div className="toasts" role="status" aria-live="polite">{list.map((t) => <div key={t.id} className={`toast ${t.tone}`}>{t.text}<button onClick={() => set((l) => l.filter((x) => x.id !== t.id))} aria-label="Dismiss"><Icon name="close" /></button></div>)}</div>
  </ToastCtx.Provider>;
}

/** Runs an action, shows the result, and refreshes the page's server data. */
export function useAction() {
  const router = useRouter(), toast = useToast();
  const [busy, setBusy] = useState(false), [refreshing, start] = useTransition();
  const run = useCallback(async <T = any,>(action: string, body: unknown, o: { ok?: string | ((r: T) => string); quiet?: boolean; refresh?: boolean; onError?: (e: ApiError) => boolean } = {}): Promise<T | null> => {
    setBusy(true);
    try {
      const r = await api<T>(action, body);
      if (o.ok) toast(typeof o.ok === "function" ? o.ok(r) : o.ok);
      if (o.refresh !== false) start(() => router.refresh());
      return r;
    } catch (e) {
      if (o.onError?.(e as ApiError)) { start(() => router.refresh()); return null; }
      if (!o.quiet) toast((e as Error).message, "bad");
      return null;
    } finally { setBusy(false); }
  }, [router, toast]);
  return { run, busy: busy || refreshing };
}

export function Modal({ title, open, onClose, children, wide }: { title: string; open: boolean; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const d = ref.current; if (open && d && !d.open) d.showModal(); if (!open && d?.open) d.close(); }, [open]);
  if (!open) return null;
  return <dialog ref={ref} className={wide ? "modal wide" : "modal"} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }}>
    <header><h2 id={id}>{title}</h2><button type="button" className="icon" onClick={onClose} aria-label="Close"><Icon name="close" /></button></header>
    <div className="modal-body">{children}</div>
  </dialog>;
}

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return <label className={`field ${className ?? ""}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}
export const Check = ({ label, name, defaultChecked, checked, onChange }: { label: ReactNode; name?: string; defaultChecked?: boolean; checked?: boolean; onChange?: (v: boolean) => void }) =>
  <label className="check"><input type="checkbox" name={name} defaultChecked={defaultChecked} checked={checked} onChange={onChange ? (e) => onChange(e.target.checked) : undefined} /><span>{label}</span></label>;

/** A form that posts its fields to an action. Errors appear inside the form, next to the button. */
export function ActionForm({ action, extra, map, onDone, submit, ok, children, className, danger, refresh }: {
  action: string; extra?: Record<string, unknown>; map?: (f: Record<string, any>, form: HTMLFormElement) => Record<string, unknown>; onDone?: (r: any) => void; submit: string; ok?: string; children: ReactNode; className?: string; danger?: boolean; refresh?: boolean;
}) {
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), router = useRouter(), toast = useToast();
  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget, raw = Object.fromEntries(new FormData(form)) as Record<string, any>;
    setBusy(true); setError("");
    try {
      const r = await api(action, { ...extra, ...(map ? map(raw, form) : raw) });
      if (ok) toast(ok);
      if (refresh !== false) router.refresh();
      onDone?.(r);
    } catch (x) { setError((x as Error).message); } finally { setBusy(false); }
  };
  return <form onSubmit={onSubmit} className={className ?? "form"}>{children}
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="form-actions"><button className={danger ? "btn danger" : "btn"} disabled={busy}>{busy ? "Working..." : submit}</button></div>
  </form>;
}
export function ConfirmButton({ label, question, action, body, ok, className, confirmLabel }: { label: string; question: string; action: string; body: unknown; ok?: string; className?: string; confirmLabel?: string }) {
  const [open, setOpen] = useState(false), { run, busy } = useAction();
  return <><button type="button" className={className ?? "btn ghost small"} onClick={() => setOpen(true)}>{label}</button>
    <Modal title={label} open={open} onClose={() => setOpen(false)}><p>{question}</p>
      <div className="form-actions"><button className="btn ghost" onClick={() => setOpen(false)}>Cancel</button><button className="btn danger" disabled={busy} onClick={async () => { if (await run(action, body, { ok })) setOpen(false); }}>{confirmLabel ?? label}</button></div></Modal></>;
}
