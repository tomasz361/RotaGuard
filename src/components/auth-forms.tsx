"use client";
import Link from "next/link";
import { useId, useState } from "react";
import { ActionForm, Field } from "./ui";
import { Icon } from "./icons";
import { HomeFields } from "./setup-forms";

const go = (u: string) => { location.href = u; };
function Password({ label, hint, isNew }: { label: string; hint?: string; isNew?: boolean }) {
  const id = useId(), [show, setShow] = useState(false);
  return <div className="field"><label htmlFor={id}>{label}</label><span className="secret"><input id={id} name="password" type={show ? "text" : "password"} minLength={isNew ? 10 : undefined} autoComplete={isNew ? "new-password" : "current-password"} required /><button type="button" className="icon" aria-pressed={show} aria-label="Show what I typed" title="Show what I typed" onClick={() => setShow(!show)}><Icon name="eye" /></button></span>{hint && <small>{hint}</small>}</div>;
}
export const LoginForm = () => <><ActionForm action="login" submit="Sign in" refresh={false} onDone={() => go("/start")}><Field label="Email"><input name="email" type="email" autoComplete="email" required /></Field><Password label="Password" /></ActionForm><p className="center" style={{ marginTop: "1rem" }}><Link href="/forgot">Forgotten your password?</Link></p></>;
export const SignupForm = () => <ActionForm action="signup" submit="Start free pilot" refresh={false} onDone={(r) => go(`/h/${r.homeId}/settings`)} map={(f) => { const { name, careType, address, jurisdiction, registrationNo, bedCount, yourName, ...rest } = f; return { ...rest, name: yourName, home: { name, careType, address, jurisdiction, registrationNo, bedCount } }; }}>
  <fieldset><legend>About you</legend><div className="grid2"><Field label="Your name"><input name="yourName" autoComplete="name" required /></Field><Field label="Job title"><input name="jobTitle" required defaultValue="Registered Manager" /></Field><Field label="Work email"><input name="email" type="email" autoComplete="email" required /></Field><Password label="Password" hint="At least 10 characters" isNew /><Field label="Company or provider name"><input name="orgName" required /></Field></div></fieldset><fieldset><legend>Your first home</legend><HomeFields /></fieldset></ActionForm>;
export function ForgotForm() { const [done, setDone] = useState(false); return done ? <p>If that address has an account, a reset link is on its way. It works for 3 days.</p> : <ActionForm action="forgotPassword" submit="Email me a link" onDone={() => setDone(true)}><Field label="Email"><input name="email" type="email" required autoComplete="email" /></Field></ActionForm>; }
export const SetPasswordForm = ({ token }: { token: string }) => <ActionForm action="setPassword" extra={{ token }} submit="Save password" refresh={false} onDone={() => go("/start")}><Password label="New password" hint="At least 10 characters" isNew /></ActionForm>;
