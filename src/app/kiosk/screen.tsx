"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/components/ui";
import { fmtTime } from "@/domain/time";

export function Pair({ token }: { token: string }) {
  const [msg, setMsg] = useState(""), [busy, setBusy] = useState(false);
  return <main className="kiosk"><h1>Use this device for clock-in?</h1><p>Staff will pick their name and enter a 4-digit PIN.</p><p><button className="btn" disabled={busy} onClick={async () => { setBusy(true); try { await api("kioskPair", { token }); location.replace("/kiosk"); } catch (e) { setMsg((e as Error).message); setBusy(false); } }}>Link this device</button></p><p role="alert">{msg}</p></main>;
}
interface P { id: string; name: string; since: string | null; due: string | null }
export function Kiosk({ home, people }: { home: string; people: P[] }) {
  const router = useRouter(), [now, setNow] = useState(""), [q, setQ] = useState(""), [who, setWho] = useState<P | null>(null), [pin, setPin] = useState(""), [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null), sending = useRef(false);
  useEffect(() => { const f = () => setNow(fmtTime(new Date())); f(); const a = setInterval(f, 5000), b = setInterval(() => router.refresh(), 60_000); return () => { clearInterval(a); clearInterval(b); }; }, [router]);
  // Return to the name list if someone walks away.
  useEffect(() => { if (!who) return; const t = setTimeout(() => { setWho(null); setPin(""); setMsg(null); }, 30_000); return () => clearTimeout(t); }, [who, pin]);
  const send = useCallback(async (code: string) => {
    if (sending.current || !who) return;
    sending.current = true;
    try {
      const r = await api<any>("kioskClock", { staffId: who.id, pin: code }), at = fmtTime(new Date(r.at)), first = who.name.split(" ")[0];
      setMsg({ text: r.duplicate ? `${first}, you already clocked ${r.action} at ${at}.` : r.action === "out" ? `Goodbye ${first}. Clocked out at ${at}.` : `Hello ${first}. Clocked in at ${at}.${r.shift ? ` ${r.shift.unit}.` : " No rostered shift was found, so a manager will check this."}` });
      setWho(null); setQ(""); router.refresh(); setTimeout(() => setMsg(null), 7000);
    } catch (e) { setMsg({ text: (e as Error).message, bad: true }); } finally { setPin(""); sending.current = false; }
  }, [who, router]);
  const key = useCallback((k: string) => { if (sending.current) return; setMsg((m) => (m?.bad ? null : m)); const n = k === "del" ? pin.slice(0, -1) : (pin + k).slice(0, 4); setPin(n); if (n.length === 4) void send(n); }, [pin, send]);
  useEffect(() => { if (!who) return; const f = (e: KeyboardEvent) => { if (/^\d$/.test(e.key)) key(e.key); if (e.key === "Backspace") key("del"); if (e.key === "Escape") { setWho(null); setPin(""); } }; addEventListener("keydown", f); return () => removeEventListener("keydown", f); }, [who, key]);
  const list = people.filter((p) => p.name.toLowerCase().includes(q.toLowerCase())), Name = (p: P) => <button key={p.id} className={p.since ? "in" : ""} onClick={() => { setWho(p); setMsg(null); }}>{p.name}<small>{p.since ? `In since ${p.since}` : p.due ?? "Not rostered now"}</small></button>;
  return <main className="kiosk"><div className="row spread"><h1>{home}</h1><div className="clock">{now}</div></div>
    {msg && <p role="status" className={msg.bad ? "said bad" : "said"}>{msg.text}</p>}
    {who ? <div className="pad"><h2>{who.name}</h2><p>{who.since ? "Enter your PIN to clock out" : "Enter your PIN to clock in"}</p><div className="dots" aria-label={`${pin.length} of 4 digits entered`}>{[0, 1, 2, 3].map((i) => <i key={i} className={i < pin.length ? "on" : ""} />)}</div><div className="keys">{["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((k) => <button key={k} onClick={() => key(k)}>{k}</button>)}<button onClick={() => { setWho(null); setPin(""); setMsg(null); }} style={{ fontSize: "1rem" }}>Back</button><button onClick={() => key("0")}>0</button><button onClick={() => key("del")} style={{ fontSize: "1rem" }}>Delete</button></div></div>
      : <><input type="search" aria-label="Find your name" placeholder="Find your name" value={q} onChange={(e) => setQ(e.target.value)} />{list.some((p) => p.since || p.due) && <section><h2>On shift or due soon</h2><div className="names">{list.filter((p) => p.since || p.due).map(Name)}</div></section>}<section><h2>Everyone else</h2><div className="names">{list.filter((p) => !p.since && !p.due).map(Name)}</div></section></>}
  </main>;
}
