/*
 * The Applications screen
 *
 * In plain words: a table of every application, its status and what the company answered.
 */

import { useCallback, useEffect, useState } from "react";
import { api, openJob, hasExtension, type Application } from "./api";
import { byDay, nextSort, sortApplications, type Sort, type SortKey } from "./sortApplications";

// Plain words for each status
const STATUS: Record<string, [string, string]> = {
  queued: ["⏳ Waiting", "gray"],
  processing: ["Preparing", "blue"],
  ready_for_review: ["Ready to send", "green"],
  approved: ["Approved", "green"],
  manual_review: ["Needs you", "orange"],
  submitted: ["Sent", "purple"],
  failed: ["Problem", "red"],
  job_closed: ["Closed", "gray"]
};
// A company's answer in plain words
const OUTCOME: Record<string, string> = {
  rejected: "Rejected",
  interview: "Interview",
  assessment: "Test",
  next_step: "Next step",
  offer: "Offer"
};
// The columns of the table
const COLUMNS: [SortKey, string][] = [
  ["company", "Company"],
  ["title", "Job"],
  ["platform", "Where"],
  ["status", "Status"],
  ["reply", "Reply"],
  ["updated", "Date"]
];
// The buttons above the table
const FILTERS = ["all", "needs you", "sent", "replies"] as const;

// Buttons, in plain words
const ACTION: Record<string, [string, string]> = {
  fill: [
    "Open & fill",
    "Opens the job in your own browser; press Fill this page in the extension if it isn't filled. You check it and press Submit."
  ],
  "not-sent": [
    "It wasn't sent",
    "No confirmation email came: marks it as not sent, so you can send it in your browser."
  ],
  sent: ["I sent it", "You already sent this one in your browser: marks it as sent."]
};

// What was sent in one application
type Sent = {
  company: string;
  title: string;
  status: string;
  url: string;
  sentAt: string | null;
  approval: string | null;
  fields: { label: string; value: string; source: string }[];
  coverLetter: boolean;
  byExtension: boolean;
};
// How an application was sent (some ways exist only in older applications)
const APPROVAL: Record<string, string> = {
  auto: "sent by the app (your standing OK in Settings)",
  choice: "sent after you pressed Apply",
  review: "sent from the review window",
  button: "you pressed Send in the app",
  telegram: "sent from Telegram",
  extension: "you pressed Submit in your browser",
  user: "you marked it as sent",
  email: "confirmed by the company's email"
};
// The color for each source of an answer
const SOURCE_CLASS: Record<string, string> = {
  "AI draft": "src-ai",
  "Learned answer": "src-learned",
  You: "src-you",
  "Agreement (you allowed it)": "src-agree"
};

// What the app put into the form, and where each answer came from
function SentPanel({ id, onClose }: { id: number; onClose: () => void }) {
  const [data, setData] = useState<Sent | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api<Sent>(`/applications/${id}/details`)
      .then(setData)
      .catch(() => setError("Couldn't load it."));
  }, [id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const sources = data ? [...new Set(data.fields.map(f => f.source))] : [];
  return (
    <div className="panel-backdrop" onClick={onClose}>
      <aside
        className="panel wide"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-label="What was sent"
      >
        <button className="ghost close" onClick={onClose} aria-label="Close">
          ✕
        </button>
        {!data ? (
          <p className="muted">{error || "Loading…"}</p>
        ) : (
          <>
            <p className="eyebrow">
              {data.status === "submitted" ? "What was sent" : "What I filled so far"}
            </p>
            <h2 className="display small-display">{data.company}</h2>
            <p className="muted">{data.title}</p>
            {data.status === "submitted" && (
              <p className="small">
                {data.sentAt
                  ? new Date(data.sentAt).toLocaleString(undefined, {
                      dateStyle: "medium",
                      timeStyle: "short"
                    })
                  : "Sent"}
                {data.approval && APPROVAL[data.approval] ? ` · ${APPROVAL[data.approval]}` : ""}
              </p>
            )}
            {data.byExtension && (
              <p className="muted small">
                Filled in your browser: if you changed a field before pressing Submit, the page has your
                version.
              </p>
            )}
            <p className="small">
              {sources.map(src => (
                <span key={src} className={`source ${SOURCE_CLASS[src] ?? ""}`}>
                  {src}: {data.fields.filter(f => f.source === src).length}
                </span>
              ))}
              {data.coverLetter && <span className="source src-ai">Cover letter (AI draft, checked)</span>}
            </p>
            <table className="sent-table">
              <thead>
                <tr>
                  <th>Question</th>
                  <th>Answer</th>
                  <th>From</th>
                </tr>
              </thead>
              <tbody>
                {data.fields.map((f, i) => (
                  <tr key={i}>
                    <td>{f.label}</td>
                    <td className="answer">{f.value}</td>
                    <td>
                      <span className={`source ${SOURCE_CLASS[f.source] ?? ""}`}>{f.source}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!data.fields.length && <p className="muted">No answers were saved for this one.</p>}
            <p>
              <a href={data.url} target="_blank" rel="noopener noreferrer">
                Open the job page ↗
              </a>
            </p>
          </>
        )}
      </aside>
    </div>
  );
}

// The screen itself: search, buttons, table and details
export default function Applications() {
  const [list, setList] = useState<Application[] | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  const [details, setDetails] = useState<number | null>(null);
  const [letter, setLetter] = useState<{ id: number; company: string; paragraphs: string[] } | null>(null);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>({ key: "updated", reverse: false });
  const [message, setMessage] = useState("");

  const load = useCallback(() => {
    api<Application[]>("/applications")
      .then(setList)
      .catch(() => setList(l => l ?? []));
  }, []);

  // Refresh every 10 seconds: statuses change while the app works
  useEffect(() => {
    load();
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, [load]);

  // "Got a reply": saved like a Gmail reply (shown on Today)
  const markReply = async (id: number, outcome: string) => {
    setList(l => l?.map(x => (x.id === id ? { ...x, outcome } : x)) ?? l);
    await api(`/applications/${id}/reply`, { method: "POST", body: JSON.stringify({ outcome }) }).catch(
      () => {}
    );
    load();
  };

  const act = async (a: Application, action: string) => {
    // In the user's own browser: the extension fills it there
    if (action === "fill") {
      if (!hasExtension())
        return setMessage("Open & fill needs the CS Basher extension in Chrome on this PC.");
      openJob({ url: a.url, platform: "site" });
      return setMessage(
        `${a.company} opened in a new tab: the extension fills it. Check the red-outlined fields, then press Submit application.`
      );
    }
    if (action === "sent" && !confirm(`Mark ${a.company} as sent? Only if you already submitted it.`)) return;
    const result = await api<{ ok: boolean; message: string }>(`/applications/${a.id}/${action}`, {
      method: "POST"
    }).catch(() => ({ ok: false, message: "Can't reach the app." }));
    setMessage(`${a.company}: ${result.message}`);
    setTimeout(load, 1500);
  };

  if (!list) return <div className="muted">Loading…</div>;

  const shown = sortApplications(
    list.filter(
      a =>
        (filter === "all" ||
          (filter === "needs you" && ["manual_review", "ready_for_review", "approved"].includes(a.status)) ||
          (filter === "sent" && a.status === "submitted") ||
          (filter === "replies" && a.outcome && a.outcome !== "applied")) &&
        `${a.company} ${a.title}`.toLowerCase().includes(search.toLowerCase())
    ),
    sort
  );

  const showLetter = async (a: Application) => {
    if (letter?.id === a.id) return setLetter(null);
    const { paragraphs } = await api<{ paragraphs: string[] }>(`/applications/${a.id}/cover-letter`).catch(
      () => ({ paragraphs: [] })
    );
    setLetter({ id: a.id, company: a.company, paragraphs });
  };

  return (
    <div className="card">
      <div className="row">
        {FILTERS.map(f => (
          <button key={f} className={filter === f ? "chip active" : "chip"} onClick={() => setFilter(f)}>
            {f[0].toUpperCase() + f.slice(1)}
          </button>
        ))}
        <input
          className="search"
          placeholder="Search company or title"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
      </div>
      {message && <div className="message">{message}</div>}
      {letter && (
        <div className="letter">
          <div className="row">
            <b>Cover letter for {letter.company}</b>
            <span className="muted small">
              AI draft, checked against your resume. Sent only with your OK.
            </span>
            <button className="small-button" onClick={() => setLetter(null)}>
              Close
            </button>
          </div>
          {letter.paragraphs.length ? (
            letter.paragraphs.map((p, i) => <p key={i}>{p}</p>)
          ) : (
            <p className="muted">Not found.</p>
          )}
        </div>
      )}
      <table>
        <thead>
          <tr>
            {COLUMNS.map(([key, name]) => {
              const active = sort.key === key;
              return (
                <th key={key} aria-sort={active ? (sort.reverse ? "descending" : "ascending") : undefined}>
                  <button
                    className={active ? "sort active" : "sort"}
                    title={`Sort by ${name.toLowerCase()}`}
                    onClick={() => setSort(s => nextSort(s, key))}
                  >
                    {name} <span aria-hidden>{active ? (sort.reverse ? "▲" : "▼") : "↕"}</span>
                  </button>
                </th>
              );
            })}
            <th></th>
          </tr>
        </thead>
        <tbody>
          {/* Sorted by date: one section per day, with its count */}
          {(sort.key === "updated" ? byDay(shown, new Date()) : [{ day: "", rows: shown }]).map(group => [
            group.day && (
              <tr key={`day-${group.day}`} className="day-row">
                <td colSpan={COLUMNS.length + 1}>
                  <b>{group.day}</b>{" "}
                  <span className="muted small">
                    · {group.rows.length} {group.rows.length === 1 ? "company" : "companies"}
                  </span>
                </td>
              </tr>
            ),
            ...group.rows.map(a => {
              const [label, color] = STATUS[a.status] ?? [a.status, "gray"];
              return (
                <tr key={a.id}>
                  <td>
                    <b>{a.company}</b>
                  </td>
                  <td>
                    <a href={a.url} target="_blank" rel="noopener noreferrer">
                      {a.title}
                    </a>
                  </td>
                  <td className="muted" style={{ textTransform: "capitalize" }}>
                    {a.platform}
                  </td>
                  <td>
                    <span className="status">
                      <span className={`dot ${color}`} />
                      {label}
                    </span>
                    {a.required > 0 && a.status !== "submitted" && (
                      <span className="muted small">
                        {" "}
                        {a.filled}/{a.required}
                      </span>
                    )}
                    {a.problem && <div className="problem small">{a.problem}</div>}
                  </td>
                  <td>
                    {a.status === "submitted" ? (
                      <select
                        className="reply-pick"
                        value={a.outcome ?? "applied"}
                        title="Got a reply? Mark it here (Gmail does it by itself when connected)"
                        onChange={e => markReply(a.id, e.target.value)}
                      >
                        <option value="applied">No reply yet</option>
                        {Object.entries(OUTCOME).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    ) : (
                      ""
                    )}
                  </td>
                  <td className="muted small" title={a.submittedAt ? "Sent" : "Last change"}>
                    {new Date(a.submittedAt || a.updatedAt).toLocaleDateString(undefined, {
                      month: "short",
                      day: "numeric"
                    })}
                  </td>
                  <td className="buttons">
                    {!["queued", "processing", "job_closed"].includes(a.status) && (
                      <button
                        className="small-button"
                        title="Every answer and where it came from"
                        onClick={() => setDetails(a.id)}
                      >
                        {a.status === "submitted" ? "What was sent" : "Answers"}
                      </button>
                    )}
                    {a.coverLetter && (
                      <button
                        className="small-button"
                        title="Read the cover letter I wrote"
                        onClick={() => showLetter(a)}
                      >
                        Letter
                      </button>
                    )}
                    {a.actions.map(action => (
                      <button
                        key={action}
                        className="small-button"
                        title={ACTION[action][1]}
                        onClick={() => act(a, action)}
                      >
                        {ACTION[action][0]}
                      </button>
                    ))}
                  </td>
                </tr>
              );
            })
          ])}
        </tbody>
      </table>
      {!shown.length && <p className="muted">Nothing here.</p>}
      {details !== null && <SentPanel id={details} onClose={() => setDetails(null)} />}
      <AppliedElsewhere onDone={load} />
    </div>
  );
}

// Jobs the user applied to without the app: saved as sent, so the app
// never picks them; added by mistake ones can be taken back
function AppliedElsewhere({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [links, setLinks] = useState("");
  const [result, setResult] = useState<string[]>([]);
  const run = async (remove: boolean) => {
    const r = await api<{ results: { result: string }[]; more: boolean }>("/applications/manual", {
      method: "POST",
      body: JSON.stringify({ links, remove })
    }).catch(() => null);
    if (!r) return setResult(["Can't reach the app."]);
    setResult([...r.results.map(x => x.result), ...(r.more ? ["Only the first 50 links were used."] : [])]);
    if (r.results.length) setLinks("");
    onDone();
  };
  if (!open)
    return (
      <p className="muted small" style={{ marginTop: 16 }}>
        <a
          href="#"
          onClick={e => {
            e.preventDefault();
            setOpen(true);
          }}
        >
          Applied to jobs without the app? Add them
        </a>
      </p>
    );
  return (
    <div className="applied-elsewhere">
      <h3>Jobs I applied to myself</h3>
      <p className="muted small">
        Paste the job links, one per line. They are saved as sent, and the app never picks them.
      </p>
      <textarea rows={3} value={links} onChange={e => setLinks(e.target.value)} placeholder="https://..." />
      <div className="row">
        <button className="primary" disabled={!links.trim()} onClick={() => run(false)}>
          Add as sent
        </button>
        <button className="ghost" disabled={!links.trim()} onClick={() => run(true)}>
          Remove (added by mistake)
        </button>
      </div>
      {result.length > 0 && (
        <ul className="small">
          {result.map((r, i) => (
            <li key={i}>{r}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
