import { useEffect, useState } from "react";
import { api } from "./api";

type Missed = { label: string; type: string; required: boolean; reason: string };
type Form = { id: string; host: string; url: string; finished: boolean; at: string; required: number; filled: number; missed: Missed[] };
type Summary = {
  days: number; count: number; required: number; filled: number; forms: Form[];
  often: { label: string; type: string; reason: string; count: number; hosts: string[] }[]; text: string;
};

const percent = (filled: number, required: number) => required ? `${Math.round(100 * filled / required)}%` : "-";

// How well the extension fills forms, and what it missed
export default function Forms() {
  const [s, setS] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const load = () => { setError(""); api<Summary>("/fills").then(setS).catch(() => setError("Can't load this. Press Restart app, then try again.")); };
  useEffect(load, []);

  if (error) return <section className="card"><p>{error}</p><button onClick={load}>Try again</button></section>;
  if (!s) return <p className="muted">Loading…</p>;
  const copy = () => navigator.clipboard.writeText(s.text)
    .then(() => setCopied("✓ Copied"), () => setCopied("Could not copy"));

  return (
    <div className="stack">
      <section className="card">
        <h2>Form filling</h2>
        {s.count === 0
          ? <p>No forms yet. Open a job, click the extension icon, then "Fill this page". The result shows up here.</p>
          : <>
            <p><b>{percent(s.filled, s.required)}</b> of required fields filled by me: {s.filled} of {s.required}, on {s.count} form{s.count === 1 ? "" : "s"} in the last {s.days} days.</p>
            <div className="row"><button onClick={copy}>Copy report</button><button onClick={load}>Refresh</button><span>{copied}</span></div>
          </>}
        <p className="muted small">I save the names of the fields and what happened to them, never your answers. It stays on this computer. Each Workday step counts as one form.</p>
      </section>

      {s.often.length > 0 && <section className="card">
        <h2>Missed most often</h2>
        <ul>{s.often.slice(0, 10).map((m, i) => <li key={i}><b>{m.label}</b>: {m.reason} <span className="muted small">({m.count}×, {m.hosts.slice(0, 3).join(", ")})</span></li>)}</ul>
      </section>}

      {s.forms.length > 0 && <section className="card">
        <h2>Forms</h2>
        {s.forms.map(f => (
          <details key={f.id}>
            <summary><b>{f.host}</b>: {f.filled} of {f.required} ({percent(f.filled, f.required)}){f.missed.length ? `, ${f.missed.length} to look at` : ", nothing missed"} <span className="muted small">{new Date(f.at).toLocaleString()}{f.finished ? "" : " · before you pressed Submit"}</span></summary>
            <ul>{f.missed.map((m, i) => <li key={i}>{m.label}: {m.reason}</li>)}</ul>
            <a href={f.url} target="_blank" rel="noreferrer">Open this form</a>
          </details>
        ))}
      </section>}
    </div>
  );
}
