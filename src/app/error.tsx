"use client";
export default function Page({ reset }: { reset: () => void }) { return <main className="gate"><div className="panel"><h1>This page didn&apos;t load</h1><p>Your records are safe. Try again, and if it keeps happening contact support.</p><button className="btn" onClick={reset}>Try again</button></div></main>; }
