import { useCallback, useEffect, useState } from "react";
import { PauseButton, usePaused } from "./Pause";
import { api, openJob, hasExtension, fillLever, MODES, type Job, type JobDetails, type Mode } from "./api";

type TodayData = {
  summary: null | { at: string; jobsFound: number | null; applying: number; newApplying: number; greenhouse: number; lever: number; extensionJobs: number };
  counts: { preparing: number; ready: number; need_you: number; submitted_today: number; submitted: number };
  replies: { company: string; title: string | null; outcome: string; received_at: string; deadline?: string | null }[];
  jobs: Job[];
  later: Job[];
  // Apply pressed, not confirmed sent yet
  applied?: Job[];
  mode: Mode | "custom";
  testMode?: boolean;
  demo?: boolean;
  sending: Sending[];
  // Owner only: open problem reports on GitHub
  issues?: { number: number; title: string; url: string; createdAt: string }[];
};

type Sending = { id: number; company: string; title: string; sendAt: string };

// Undo send: what the app sends by itself waits 10 minutes here
function SendingSoon({ items, onCancel, onDue, held }: { items: Sending[]; onCancel: (s: Sending) => void; onDue: () => void; held: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  // Reload shortly after a send time passes (the app sends every 30 s)
  useEffect(() => {
    const next = Math.min(...items.map(s => new Date(s.sendAt).getTime()));
    if (!Number.isFinite(next)) return;
    const t = setTimeout(onDue, Math.max(0, next - Date.now()) + 35_000);
    return () => clearTimeout(t);
  }, [items, onDue]);
  const left = (s: Sending) => {
    const ms = new Date(s.sendAt).getTime() - now;
    if (ms <= 0) return held ? `held: ${held}` : "sending now…";
    const m = Math.floor(ms / 60000), sec = Math.floor((ms % 60000) / 1000);
    return `sends in ${m}:${String(sec).padStart(2, "0")}`;
  };
  return (
    <section>
      <div className="section-head"><h2>Sending soon</h2><span className="muted small">Changed your mind? Cancel keeps it unsent; you can still send it from Applications.</span></div>
      <ul className="lines sending">
        {items.map(s => (
          <li key={s.id}>
            <span className="grow"><b>{s.company}</b> <span className="muted small">· {s.title}</span></span>
            <span className="countdown">{left(s)}</span>
            <button className="ghost" onClick={() => onCancel(s)}>Cancel</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

type Progress = {
  running: boolean;
  step: "jobs" | "descriptions" | "picking" | "replies" | "preparing" | "countdown" | null;
  since: string | null;
  startsAt: string | null;
  preparing: null | { done: number; left: number; current: string[]; readyAt: string | null };
};

const STEP_TEXT: Record<string, string> = {
  jobs: "Finding new jobs",
  descriptions: "Reading job descriptions",
  picking: "Picking today's jobs",
  replies: "Checking your email for company replies",
  preparing: "Filling applications"
};

const clock = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

// What the bot is doing now (the morning routine, then preparing
// applications) and about when everything will be ready. Asks every
// 3 s while something runs, every 15 s otherwise; onDone reloads Today.
function RunProgress({ kick, onDone, paused }: { kick: number; onDone: () => void; paused: boolean }) {
  const [p, setP] = useState<Progress | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout>, wasRunning = false;
    const ask = async () => {
      const next = await api<Progress>("/progress").catch(() => null);
      if (stop) return;
      if (next) {
        if (wasRunning && !next.running) onDone();
        wasRunning = next.running;
        setP(next);
      }
      timer = setTimeout(ask, next?.running ? 3000 : 15000);
    };
    void ask();
    return () => { stop = true; clearTimeout(timer); };
  }, [kick, onDone]);
  useEffect(() => {
    if (!p?.running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [p?.running]);
  if (!p?.running) return null;

  // The scheduled run waits a minute: Start now or Cancel today's run
  if (p.step === "countdown" && p.startsAt) {
    const decide = async (what: "now" | "cancel") => {
      await api(`/run/daily/${what}`, { method: "POST" }).catch(() => {});
      setP(null);
      if (what === "cancel") onDone();
    };
    return (
      <section className="run-progress">
        <div className="section-head">
          <h2>☀️ Morning routine starts in {clock(new Date(p.startsAt).getTime() - now)}</h2>
        </div>
        <p className="muted small">I'll find new jobs and fill applications. Not today? Cancel it; you can still run it later.</p>
        <div className="row">
          <button className="primary" onClick={() => decide("now")}>Start now</button>
          <button onClick={() => decide("cancel")}>Cancel today's run</button>
        </div>
      </section>
    );
  }

  const prep = p.preparing;
  const total = prep ? prep.done + prep.left : 0;
  const readyIn = prep?.readyAt ? new Date(prep.readyAt).getTime() - now : null;
  return (
    <section className="run-progress">
      <div className="section-head">
        <h2><span className="spinner" /> {STEP_TEXT[p.step ?? ""] ?? "Working"}…</h2>
        {p.since && <span className="muted small">{clock(now - new Date(p.since).getTime())}</span>}
      </div>
      {p.step !== "preparing" && <p className="muted small">Step {["jobs", "descriptions", "picking", "replies"].indexOf(p.step ?? "") + 1} of the morning routine. Then I fill the applications and tell you when they're ready.</p>}
      {prep && total > 0 && <>
        <div className="bar"><div style={{ width: `${Math.round(100 * prep.done / total)}%` }} /></div>
        <p>
          <b>{prep.done}</b> of <b>{total}</b> ready{prep.current.length ? <span className="muted"> · now: {prep.current.join(", ")}</span> : null}
        </p>
        <p className="muted small">
          {paused ? "Paused: the one being filled finishes, then I wait for Resume."
            : readyIn === null ? "Almost done…"
            : readyIn <= 15_000 ? "Almost done…"
            : `All ready in about ${Math.max(1, Math.round(readyIn / 60000))} min (around ${new Date(prep.readyAt!).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}). You can close this; I'll notify your phone.`}
        </p>
      </>}
    </section>
  );
}

// A test's deadline: "due Fri, Mar 5 (in 3 days)", "past due"
const dueText = (deadline: string | null | undefined) => {
  if (!deadline) return "";
  const d = new Date(deadline);
  const days = Math.ceil((d.getTime() - Date.now()) / 86_400_000);
  if (days < 0) return `was due ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
  const when = days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
  return `due ${d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} (${when})`;
};

const day = (d: string | null | undefined) => d ? new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";

// "Read more": the posting before deciding. The description is shown
// as plain text (it comes from the company's page).
function JobPanel({ id, onClose, onApply, onLater, onSkip }: { id: number; onClose: () => void; onApply: () => void; onLater: () => void; onSkip: () => void }) {
  const [job, setJob] = useState<JobDetails | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { api<JobDetails>(`/jobs/${id}`).then(setJob).catch(() => setFailed(true)); }, [id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="panel-backdrop" onClick={onClose}>
      <aside className="panel" onClick={e => e.stopPropagation()} role="dialog" aria-label="Job details">
        <button className="ghost close" onClick={onClose} aria-label="Close">✕</button>
        {!job ? <p className="muted">{failed ? "Can't load this job." : "Loading the posting…"}</p> : (
          <>
            <p className="eyebrow">{PLATFORM[job.platform] ?? job.platform}{job.postedAt ? ` · posted ${day(job.postedAt)}` : ""}</p>
            <h2 className="display small-display">{job.title}</h2>
            <p className="company">{job.company}</p>
            <ul className="facts">
              <li><b>{job.score}</b> match</li>
              {job.locations.length > 0 && <li>{job.locations.slice(0, 3).join(" · ")}</li>}
              {job.pay && <li>{job.pay}</li>}
            </ul>
            {job.haveSkills.length > 0 && <p className="small">✓ You have: {job.haveSkills.join(", ")}</p>}
            {job.missingSkills.length > 0 && <p className="small gap">Not on your resume: {job.missingSkills.join(", ")}</p>}
            <div className="actions">
              <button className="ghost" onClick={onSkip}>Not for me</button>
              <button className="ghost" onClick={onLater}>Later</button>
              <button className="primary" onClick={onApply}>Apply →</button>
            </div>
            <div className="description">{job.description || "The company's page didn't share a description. Open the posting to read it."}</div>
            <a href={job.url} target="_blank" rel="noopener noreferrer">Open the original posting ↗</a>
          </>
        )}
      </aside>
    </div>
  );
}

// Saved for later / hidden jobs, with their own buttons
function JobList({ title, jobs, empty, buttons }: { title: string; jobs: Job[]; empty: string; buttons: (job: Job) => React.ReactNode }) {
  return (
    <div>
      <div className="section-head"><h2>{title}</h2><span className="muted small">{jobs.length}</span></div>
      {jobs.length ? (
        <ul className="lines">
          {jobs.map(j => (
            <li key={j.id}>
              <span className="n">{j.score}</span>
              <span className="grow"><b>{j.company}</b> <span className="muted small">· {j.title}{j.savedAt ? ` · ${day(j.savedAt)}` : ""}</span></span>
              {buttons(j)}
            </li>
          ))}
        </ul>
      ) : <p className="muted">{empty}</p>}
    </div>
  );
}

const REPLY: Record<string, string> = { rejected: "said no", interview: "wants an interview", assessment: "sent a test", next_step: "moved you to the next step", offer: "made an offer" };
const PLATFORM: Record<string, string> = { workday: "Workday", ashby: "Ashby", greenhouse: "Greenhouse", lever: "Lever", site: "Company site" };
// Jobs the app fills by itself (no extension, works from the phone too)
const byApp = (job: Job) => job.platform === "greenhouse" || job.platform === "lever";

const greeting = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"; };

export default function Today({ name, onLoggedOut, onApplications, onSettings }: { name: string; onLoggedOut: () => void; onApplications: () => void; onSettings?: () => void }) {
  const [data, setData] = useState<TodayData | null>(null);
  const [error, setError] = useState("");
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  // Bumped when the morning routine is started here: progress asks at once
  const [kick, setKick] = useState(0);
  const [reading, setReading] = useState<number | null>(null);
  const [hidden, setHidden] = useState<Job[] | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [paused, setPaused] = usePaused();
  // Swipe: how far the card is dragged (px), null when not dragging
  const [drag, setDrag] = useState<{ start: number; startY: number; dx: number; dy: number } | null>(null);
  // A phone (no extension) can't fill job forms: "later" keeps the job for the PC
  const onPc = hasExtension();

  const load = useCallback(() => {
    api<TodayData>("/today")
      .then(d => { setData(d); setIndex(0); setError(""); })
      .catch(e => e.message === "unauthorized" ? onLoggedOut() : setError("Can't reach the app. Is the bot running?"));
  }, [onLoggedOut]);

  useEffect(load, [load]);

  const job = data?.jobs[index];

  // Apply: the app learns from it. Greenhouse and Lever jobs are
  // filled by the app; others open for the extension (on the PC).
  // On a phone without the extension, "Later" keeps the job.
  // A job leaves the cards (and the later list) once decided
  const done = useCallback((target: Job) => {
    setReading(null);
    const current = job && target.id === job.id;
    if (current) setIndex(i => i + 1);
    // A job decided from the full list leaves it too
    setData(d => d && { ...d, jobs: current ? d.jobs : d.jobs.filter(j => j.id !== target.id), later: d.later.filter(j => j.id !== target.id) });
  }, [job]);

  // Lever: the app prepares the answers first, then the extension
  // opens and fills the form (checked every 5 s for 5 minutes)
  const fillWhenPrepared = (target: Job, applicationId: number) => {
    let tries = 0;
    const timer = setInterval(async () => {
      tries++;
      const { status } = await api<{ status: string | null }>(`/applications/${applicationId}/status`).catch(() => ({ status: null }));
      if (status && ["ready_for_review", "manual_review"].includes(status)) {
        clearInterval(timer);
        fillLever(applicationId);
        setNote(`${target.company} is filled in a new tab: check it and press Submit.`);
      } else if (status === "failed" || tries > 60) {
        clearInterval(timer);
        setNote(`${target.company}: preparing didn't finish. See Applications.`);
      }
    }, 5000);
  };

  // Apply: the OK to fill (and, in Manual mode, send) this one job.
  // Greenhouse and Lever are prepared by the app; others open for the
  // extension (on the PC). On a phone, other jobs wait for the PC.
  const applyTo = useCallback((target: Job | undefined) => {
    if (!target) return;
    if (!byApp(target) && !onPc) { setNote("Open this on your PC to apply (it's saved under Later)."); void api(`/jobs/${target.id}/later`, { method: "POST" }); done(target); return; }
    // Company sites and Workday open now (the extension fills them);
    // the job moves to "Applied, not sent yet" until it is confirmed sent
    const opened = byApp(target) ? null : openJob(target);
    void api<{ queued: boolean; applicationId: number | null }>(`/jobs/${target.id}/apply`, { method: "POST" })
      .then(async r => {
        done(target);
        setData(d => d && { ...d, applied: [target, ...(d.applied ?? []).filter(j => j.id !== target.id)] });
        if (opened) {
          setNote(await opened === "extension"
            ? `${target.company} opened in a new tab. Press "Fill this page" in the extension if it isn't filled, then Submit. It stays under "Applied, not sent yet" until it's confirmed sent.`
            : `${target.company} opened in a normal tab: the extension didn't answer (if you just reloaded it, reload this window with Ctrl+R). Use "Fill this page" there, then Submit.`);
        } else if (r.queued && r.applicationId && target.platform === "lever" && onPc) {
          setNote(`Preparing ${target.company}… it opens filled in a new tab when ready.`);
          fillWhenPrepared(target, r.applicationId);
        } else if (r.queued) {
          setNote(`Filling ${target.company} now. It shows up in Applications.`);
        } else {
          setNote(`${target.company}: the app couldn't start filling it (paused, or already in Applications). It's under "Applied, not sent yet".`);
        }
      })
      .catch(() => setNote(`⚠️ The app didn't answer, so ${target.company} stays here. Is it running? Try Apply again.`));
  }, [onPc, done]);
  // "I sent it" on a job under "Applied, not sent yet"
  const sentFor = async (target: Job) => {
    const r = await api<{ result: string }>(`/jobs/${target.id}/sent`, { method: "POST" }).catch(() => null);
    if (!r) return setNote("⚠️ The app didn't answer. Try again.");
    setData(d => d && { ...d, applied: (d.applied ?? []).filter(j => j.id !== target.id) });
    setNote(r.result);
  };
  const laterFor = useCallback((target: Job | undefined) => {
    if (!target) return;
    done(target);
    setData(d => d && { ...d, later: [{ ...target, savedAt: new Date().toISOString() }, ...d.later.filter(j => j.id !== target.id)] });
    void api(`/jobs/${target.id}/later`, { method: "POST" }).catch(() => {});
  }, [done]);
  const skipFor = useCallback((target: Job | undefined) => {
    if (!target) return;
    done(target);
    setHidden(h => h && [{ ...target, savedAt: new Date().toISOString() }, ...h]);
    setData(d => d && { ...d, applied: (d.applied ?? []).filter(j => j.id !== target.id) });
    void api(`/jobs/${target.id}/skip`, { method: "POST" }).catch(() => {});
  }, [done]);
  const restore = async (target: Job) => {
    setHidden(h => h && h.filter(j => j.id !== target.id));
    await api(`/jobs/${target.id}/restore`, { method: "POST" }).catch(() => {});
  };
  const apply = useCallback(() => applyTo(job), [applyTo, job]);
  const skip = useCallback(() => skipFor(job), [skipFor, job]);
  const later = useCallback(() => laterFor(job), [laterFor, job]);

  // Keyboard: → apply, ↓ later, ← not for me (not while reading)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (reading !== null || (e.target as HTMLElement)?.closest?.("input, textarea")) return;
      if (e.key === "ArrowRight") apply();
      if (e.key === "ArrowLeft") skip();
      if (e.key === "ArrowDown") { e.preventDefault(); later(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [apply, skip, later, reading]);

  const run = async (what: "daily" | "replies") => {
    setBusy(what === "daily" ? "Running the morning routine…" : "Checking your email…");
    await api(`/run/${what}`, { method: "POST" }).catch(() => {});
    if (what === "daily") setKick(k => k + 1);
    setTimeout(() => { setBusy(""); load(); }, what === "daily" ? 4000 : 500);
  };

  if (error) return <div className="card error">{error} <button onClick={load}>Try again</button></div>;
  if (!data) return <div className="muted">Loading…</div>;

  const { summary, counts, replies } = data;
  const left = data.jobs.length - index;
  // A good reply from the last 7 days
  const interview = replies.find(r => ["interview", "offer", "assessment", "next_step"].includes(r.outcome) &&
    Date.now() - new Date(r.received_at).getTime() < 7 * 86400000);

  // The one thing to do now, most important first
  const next = counts.need_you > 0
    ? { text: `${counts.need_you} application${counts.need_you > 1 ? "s" : ""} need${counts.need_you > 1 ? "" : "s"} you.`, hint: "Answer what I couldn't, then send.", go: onApplications, button: "Open applications" }
    : counts.ready > 0
    ? { text: `${counts.ready} application${counts.ready > 1 ? "s are" : " is"} ready to send.`, hint: "Check and press Send.", go: onApplications, button: "Open applications" }
    : left > 0
    ? { text: `${left} job${left > 1 ? "s" : ""} picked for you.`, hint: onPc ? "Swipe right or press Apply; I fill the form." : "Swipe now, apply later on your PC.", go: null, button: "" }
    : { text: "You're all caught up.", hint: counts.preparing ? `I'm preparing ${counts.preparing} application(s).` : "New jobs come with the morning routine.", go: null, button: "" };

  const end = () => {
    if (!drag) return;
    if (drag.dy < -110 && Math.abs(drag.dy) > Math.abs(drag.dx)) later();
    else if (drag.dx > 110) apply();
    else if (drag.dx < -110) skip();
    setDrag(null);
  };
  const dx = drag?.dx ?? 0;

  const upNext = data.jobs.slice(index + 1, index + 5);
  const positive = new Set(replies.filter(r => r.outcome !== "rejected").map(r => r.company.toLowerCase())).size;

  return (
    <div className="today">
      <section className="hero">
        <div>
          <p className="eyebrow">{new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</p>
          <h1 className="display">{greeting()}{name ? `, ${name}` : ""}.</h1>
          <p className="lede">{next.text} <span className="muted">{next.hint}</span></p>
        </div>
        {next.go && <button className="primary" onClick={next.go}>{next.button} →</button>}
      </section>

      <section className="figures">
        <div><b>{counts.submitted_today}</b><span>sent today</span></div>
        <div><b>{counts.submitted}</b><span>sent in total</span></div>
        <div><b>{counts.preparing}</b><span>being prepared</span></div>
        <div><b>{positive}</b><span>good replies</span></div>
      </section>

      <RunProgress kick={kick} onDone={load} paused={paused === true} />

      <PauseButton className="pause-button pause-phone" />
      {paused && (
        <section className="paused-banner">
          <span className="grow">⏸ <b>Paused.</b> I'm not preparing, filling or sending anything{data.sending.length ? ` (${data.sending.length} waiting to send are held)` : ""}. The morning run waits too.</span>
          <button className="primary" onClick={() => setPaused(false)}>Resume</button>
        </section>
      )}

      {data.sending.length > 0 && (
        <SendingSoon items={data.sending} onDue={load} held={paused ? "paused" : data.testMode ? "test mode is on" : ""} onCancel={async s => {
          await api(`/applications/${s.id}/cancel-send`, { method: "POST" }).catch(() => {});
          setData(d => d && { ...d, sending: d.sending.filter(x => x.id !== s.id) });
          setNote(`${s.company} won't be sent. It's under Applications if you change your mind.`);
        }} />
      )}

      {data.testMode && !data.demo && (
        <section className="notice">🧪 Test mode is on: I fill forms but send nothing by myself. Turn it off in Settings.</section>
      )}

      {!!data.issues?.length && (
        <section className="notice issues">
          🐞 <b>{data.issues.length} open problem report{data.issues.length > 1 ? "s" : ""}</b> on GitHub
          <ul className="lines">
            {data.issues.slice(0, 5).map(i => (
              <li key={i.number}>
                <a href={i.url} target="_blank" rel="noopener noreferrer">#{i.number} {i.title}</a>
                <span className="muted small date">{day(i.createdAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {interview && (
        <section className="notice">
          <b>{interview.company}</b> {REPLY[interview.outcome]}{interview.outcome === "assessment" && interview.deadline ? `, ${dueText(interview.deadline)}` : ""}. Check your email.
        </section>
      )}

      <section className="feed">
        <div className="feed-main">
          <div className="section-head">
            <h2>Picked for you</h2>
            {left > 0 && <span className="muted small">{left} left · newest first, then best match</span>}
            {data.mode && (
              <button className="ghost small" onClick={onSettings} title="Change in Settings">
                {data.mode === "custom" ? "⚙️ Custom" : MODES.filter(m => m[0] === data.mode).map(m => `${m[1]} ${m[2]}`)[0]}
              </button>
            )}
          </div>
          {job ? (
            <article
              className="job"
              style={{ transform: `translateX(${dx}px) rotate(${dx / 40}deg)`, transition: drag ? "none" : "transform .25s ease" }}
              onPointerDown={e => { if (!(e.target as HTMLElement).closest("button")) setDrag({ start: e.clientX, startY: e.clientY, dx: 0, dy: 0 }); }}
              onPointerMove={e => drag && setDrag({ ...drag, dx: e.clientX - drag.start, dy: e.clientY - drag.startY })}
              onPointerUp={end}
              onPointerCancel={() => setDrag(null)}
            >
              <div className={`swipe-hint ${(drag?.dy ?? 0) < -60 ? "" : dx > 40 ? "yes" : dx < -40 ? "no" : ""}`}>{(drag?.dy ?? 0) < -60 ? "Later" : dx > 40 ? "Apply" : dx < -40 ? "Not for me" : ""}</div>
              <div className="job-score">
                <b className={job.score >= 80 ? "high" : job.score >= 65 ? "mid" : "low"}>{job.score}</b>
                <span>match</span>
              </div>
              <div className="job-body">
                <div className="job-meta">
                  {job.isNew && <span className="new">New</span>}
                  <span>{PLATFORM[job.platform] ?? job.platform}</span>
                  {job.location && <span>{job.location}</span>}
                </div>
                <div className="company">{job.company}</div>
                <div className="title">{job.title}</div>
                {job.reasons.length > 0 && <ul className="reasons">{job.reasons.map(r => <li key={r}>{r}</li>)}</ul>}
                {job.newSkills.length > 0 && <p className="gap">Not on your resume: {job.newSkills.join(", ")}</p>}
                <div className="actions">
                  <button className="ghost" onClick={skip}>Not for me</button>
                  <button className="ghost" onClick={later}>Later</button>
                  <button className="ghost" onClick={() => setReading(job.id)}>Read more</button>
                  <button className="primary" onClick={apply}>Apply →</button>
                </div>
                <p className="muted small">
                  {job.savedAt ? `Saved for later on ${day(job.savedAt)}. ` : ""}
                  {data.mode === "manual" && job.platform === "greenhouse" ? "Apply: I fill it and send it when every field is filled."
                    : byApp(job) ? "Apply: I fill it; you check it and press Submit."
                    : !onPc ? "On your phone: Apply saves it for your PC."
                    : job.platform === "workday" ? "Apply opens it; I sign in and fill every step."
                    : "Apply opens it; then press Fill this page in the extension."}
                </p>
              </div>
            </article>
          ) : <p className="empty">Nothing left for today. New jobs arrive with the morning routine.</p>}
          <p className="muted small">Keys: → Apply · ↓ Later · ← Not for me. Phone: swipe right, up, left.</p>
          {note && <p className="message small">{note}</p>}
        </div>

        <aside className="feed-side">
          <h3>Up next</h3>
          {upNext.length ? (
            <ol className="next-list">
              {upNext.map(j => (
                <li key={j.id} className="clickable" onClick={() => setReading(j.id)} title="Read more"><span className="n">{j.score}</span><span><b>{j.company}</b><br /><span className="muted small">{j.title}</span></span></li>
              ))}
            </ol>
          ) : <p className="muted small">Nothing after this one.</p>}
          {left > 1 && (
            <button className="ghost small-button" onClick={() => setShowAll(v => !v)}>{showAll ? "Hide the list" : `See all ${left} jobs`}</button>
          )}
        </aside>
      </section>

      {showAll && (
        <section>
          <JobList title="All picked jobs" jobs={data.jobs.slice(index)} empty="No jobs left for today."
            buttons={j => (
              <span className="row-buttons">
                <button className="ghost" onClick={() => setReading(j.id)}>Read more</button>
                <button className="ghost" onClick={() => laterFor(j)}>Later</button>
                <button className="primary" onClick={() => applyTo(j)}>Apply</button>
              </span>
            )} />
        </section>
      )}

      {!!data.applied?.length && (
        <section>
          <JobList title="Applied, not sent yet" jobs={data.applied} empty=""
            buttons={j => <span className="row-buttons">
              <button className="ghost" onClick={() => { void openJob(j); }}>Open again</button>
              <button className="ghost" onClick={() => skipFor(j)}>Not for me</button>
              <button className="primary" onClick={() => void sentFor(j)}>I sent it</button>
            </span>} />
          <p className="muted small">Each job leaves this list when it's confirmed sent: the site's thank-you page, the company's confirmation email, or your "I sent it".</p>
        </section>
      )}

      <section className="columns">
        <JobList title="Saved for later" jobs={data.later} empty="Press Later on a job to keep it here."
          buttons={j => <span className="row-buttons"><button className="ghost" onClick={() => setReading(j.id)}>Read more</button><button className="primary" onClick={() => applyTo(j)}>Apply</button></span>} />
        <div>
          {hidden === null
            ? <><div className="section-head"><h2>Hidden jobs</h2></div><button className="ghost" onClick={() => api<{ jobs: Job[] }>("/jobs/hidden").then(r => setHidden(r.jobs)).catch(() => setHidden([]))}>Show jobs I hid</button></>
            : <JobList title="Hidden jobs" jobs={hidden} empty="Nothing hidden."
                buttons={j => <button className="ghost" onClick={() => restore(j)}>Restore</button>} />}
        </div>
      </section>

      {reading !== null && (() => {
        const target = [...data.jobs, ...data.later].find(j => j.id === reading) ?? { id: reading } as Job;
        return <JobPanel id={reading} onClose={() => setReading(null)} onApply={() => applyTo(target)} onLater={() => laterFor(target)} onSkip={() => skipFor(target)} />;
      })()}

      <section className="columns">
        <div>
          <div className="section-head"><h2>This morning</h2></div>
          {summary ? (
            <ul className="lines">
              {summary.jobsFound !== null && <li><b>{summary.jobsFound}</b> new job postings found</li>}
              <li><b>{summary.applying}</b> applications started{summary.newApplying ? ` (${summary.newApplying} posted since yesterday)` : ""}</li>
              {summary.greenhouse > 0 && <li><b>{summary.greenhouse}</b> on Greenhouse, sent by the app</li>}
              {summary.lever > 0 && <li><b>{summary.lever}</b> on Lever, filled for you to submit</li>}
              <li><b>{summary.extensionJobs}</b> on Workday and company sites, above</li>
            </ul>
          ) : <p className="muted">The morning routine hasn't run yet.</p>}
          <div className="row">
            <button onClick={() => run("daily")}>Run morning routine</button>
            <button onClick={() => run("replies")}>Check email</button>
            {busy && <span className="muted small">{busy}</span>}
          </div>
        </div>
        <div>
          <div className="section-head"><h2>Replies</h2></div>
          {replies.length ? (
            <ul className="lines">
              {replies.map((r, i) => (
                <li key={i}>
                  <span className={`dot ${r.outcome === "rejected" ? "red" : "green"}`} />
                  <b>{r.company}</b> {REPLY[r.outcome] ?? r.outcome}
                  {r.title && <span className="muted small">· {r.title}</span>}
                  {r.outcome === "assessment" && r.deadline && <span className={`small due${new Date(r.deadline).getTime() - Date.now() < 2 * 86_400_000 ? " soon" : ""}`}>· {dueText(r.deadline)}</span>}
                  <span className="muted small date">{new Date(r.received_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
                </li>
              ))}
            </ul>
          ) : <p className="muted">No replies yet.</p>}
        </div>
      </section>
    </div>
  );
}
