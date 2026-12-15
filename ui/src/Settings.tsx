import { useEffect, useState } from "react";
import { AiKeys } from "./Keys";
import { AboutApp } from "./About";
import { GmailCard } from "./Gmail";
import { JobFiltersCard } from "./JobFilters";
import { themeChoice, setTheme, type ThemeChoice } from "./theme";
import { api, currentToken, MODES, type Mode, type Settings } from "./api";

type Lesson = { key: string; text: string; points: number; skips: number; applies: number };

// What the app learned from Apply / Skip, with Forget
function Learning() {
  const [learned, setLearned] = useState<Lesson[] | null>(null);
  useEffect(() => { api<{ learned: Lesson[] }>("/learning").then(r => setLearned(r.learned)).catch(() => {}); }, []);
  if (!learned) return null;
  const forget = async (key: string) =>
    setLearned((await api<{ learned: Lesson[] }>("/learning/forget", { method: "POST", body: JSON.stringify({ key }) })).learned);
  return (
    <section className="card">
      <h2>What I learned from you</h2>
      <p className="muted small">From your Apply and Skip choices and the jobs you sent yourself. It moves jobs up or down; Forget removes a line.</p>
      {learned.length ? (
        <ul className="lessons">
          {learned.map(l => (
            <li key={l.key}>
              <span>{l.text} <span className="pts">({l.points > 0 ? "+" : ""}{l.points} points · {l.applies} applied, {l.skips} skipped)</span></span>
              <button className="ghost" onClick={() => forget(l.key)}>Forget</button>
            </li>
          ))}
        </ul>
      ) : <p className="muted">Nothing yet. Skip jobs you don't want on Today and I'll learn.</p>}
    </section>
  );
}

type Result = { ok?: boolean; started?: boolean; message: string };
// Buttons that control the bot: run now, restart
function BotControls() {
  const [message, setMessage] = useState("");

  const press = async (path: string, question: string) => {
    if (!confirm(question)) return;
    const result: Result = await api<Result>(path, { method: "POST" })
      .catch(() => ({ ok: false, message: "Can't reach the app." }));
    setMessage(`${result.ok === false || result.started === false ? "" : "✅"} ${result.message}`);
  };

  return (
    <section className="card">
      <h2>Bot</h2>
      <div className="row">
        <button onClick={() => press("/run/daily", "Run the morning routine now? It finds new jobs and prepares applications.")}>Run morning routine now</button>
        <button onClick={() => press("/run/restart", "Restart the bot? It's back in about 15 seconds.")}>🔄 Restart bot</button>
      </div>
      {message && <div className="message">{message}</div>}
    </section>
  );
}

// Light, dark, or as the system
function Appearance() {
  const [choice, setChoice] = useState<ThemeChoice>(themeChoice());
  const pick = (c: ThemeChoice) => { setTheme(c); setChoice(c); };
  return (
    <section className="card">
      <h2>Appearance</h2>
      <div className="chips segmented">
        {(["system", "light", "dark"] as const).map(c => (
          <button key={c} className={choice === c ? "chip active" : "chip"} onClick={() => pick(c)}>
            {c === "system" ? "Same as device" : c}
          </button>
        ))}
      </div>
    </section>
  );
}

type Phone = { installed: boolean; signedIn: boolean; host: string | null; on: boolean; message?: string };

// The app on the phone, through the user's private Tailscale network
function PhoneAccess() {
  const [phone, setPhone] = useState<Phone | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => { api<Phone>("/phone").then(setPhone).catch(() => {}); }, []);
  if (!phone) return null;

  const turnOn = async () => {
    setBusy(true);
    setPhone(await api<Phone>("/phone", { method: "POST" }).catch(() => ({ ...phone, message: "Something went wrong." })));
    setBusy(false);
  };
  const link = phone.on && phone.host ? `https://${phone.host}/#key=${encodeURIComponent(currentToken())}` : "";

  return (
    <section className="card">
      <h2>Use it on your phone</h2>
      {phone.on ? (
        <>
          <p>Phone access is on. Open this link on your phone (send it to yourself), then <b>Add to Home screen</b>.</p>
          <div className="row">
            <button className="primary" onClick={() => { void navigator.clipboard.writeText(link); setCopied(true); }}>{copied ? "Copied" : "Copy phone link"}</button>
            <span className="muted small">The link contains your app key: keep it to yourself.</span>
          </div>
        </>
      ) : (
        <>
          <ol className="plain-steps">
            <li>Install <b>Tailscale</b> (free) on this PC and on your phone, and sign in with the same account on both.{phone.installed ? " ✓ Installed on this PC" : ""}</li>
            <li>Press the button. Only your own devices can open the app; nothing is put on the internet.</li>
          </ol>
          <div className="row">
            <button className="primary" disabled={busy || !phone.installed} onClick={turnOn}>{busy ? "Turning on…" : "Turn on phone access"}</button>
            {!phone.installed && <a href="https://tailscale.com/download" target="_blank" rel="noopener">Get Tailscale</a>}
          </div>
        </>
      )}
      {phone.message && <p className="warn">{phone.message}</p>}
    </section>
  );
}

type DemoJob = {
  platform: "greenhouse" | "lever" | "site"; company: string; title: string; url: string;
  state: "waiting" | "opening" | "filling" | "done" | "failed"; filled: number; total: number;
  answers: { label: string; value: string; source: string }[]; note: string;
};
type DemoState = { running: boolean; stage: string; error?: string; jobs: DemoJob[]; startedAt: string | null };
const DEMO_PLATFORM = { greenhouse: "Greenhouse", lever: "Lever", site: "Company site (Ashby)" };
const DEMO_STATE = { waiting: "⏳ waiting", opening: "🌐 opening", filling: "✍️ filling", done: "✅ filled, not sent", failed: "⚠️ skipped" };

// Live demo: the real filling, on three real job forms, with a made-up
// person; nothing is submitted or saved
function LiveDemo() {
  const [demo, setDemo] = useState<DemoState | null>(null);
  const [message, setMessage] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const load = () => api<DemoState>("/live-demo").then(setDemo).catch(() => {});
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    if (!demo?.running) return;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [demo?.running]);
  const start = async () => {
    const r = await api<{ ok: boolean; message: string }>("/live-demo", { method: "POST" }).catch(() => ({ ok: false, message: "Couldn't start." }));
    setMessage(r.message);
    void load();
  };
  return (
    <section className="card">
      <h2>Live demo</h2>
      <p className="muted">For showing the app: a browser window opens and I fill three real job forms (Greenhouse, Lever and a company site) with a made-up person, Alex Rivera. <b>Nothing is submitted and nothing is saved</b>; Submit is blocked on those pages. Your own profile is never used.</p>
      <div className="row">
        <button className="primary" disabled={demo?.running} onClick={start}>{demo?.running ? "Running…" : "▶ Start live demo"}</button>
        {message && <span className="muted small">{message}</span>}
      </div>
      {demo?.error && <p className="problem small">{demo.error}</p>}
      {demo && demo.jobs.length > 0 && (
        <ul className="lines demo-jobs">
          {demo.jobs.map((j, i) => (
            <li key={i}>
              <div className="grow">
                <b>{DEMO_PLATFORM[j.platform]}</b>{j.company && <> · {j.company} <span className="muted small">· {j.title}</span></>}
                <div className="small">{DEMO_STATE[j.state]}{j.total > 0 && ` · ${j.filled} of ${j.total} required fields`}{j.note && <span className="muted"> · {j.note}</span>}</div>
                {open === i && j.answers.length > 0 && (
                  <table className="sent-table">
                    <tbody>{j.answers.map((a, k) => <tr key={k}><td>{a.label}</td><td className="answer">{a.value}</td><td><span className="source">{a.source}</span></td></tr>)}</tbody>
                  </table>
                )}
              </div>
              {j.answers.length > 0 && <button className="ghost" onClick={() => setOpen(open === i ? null : i)}>{open === i ? "Hide" : `Answers (${j.answers.length})`}</button>}
            </li>
          ))}
        </ul>
      )}
      {demo && !demo.running && demo.jobs.some(j => j.state === "done") && <p className="muted small">Close the demo browser window when you're done.</p>}
    </section>
  );
}

export default function SettingsScreen() {
  const [s, setS] = useState<Settings | null>(null);
  const [saved, setSaved] = useState("");

  useEffect(() => { api<Settings>("/settings").then(setS).catch(() => setSaved("Can't load settings.")); }, []);

  if (!s) return <div className="muted">{saved || "Loading…"}</div>;

  const daily = (patch: Partial<Settings["dailyRun"]>) => setS({ ...s, dailyRun: { ...s.dailyRun, ...patch } });
  const auto = (patch: Partial<Settings["autoSubmit"]>) => setS({ ...s, autoSubmit: { ...s.autoSubmit, ...patch } });

  // A mode is saved at once
  const pickMode = async (mode: Mode) => {
    try {
      setS(await api<Settings>("/settings", { method: "PUT", body: JSON.stringify({ ...s, setMode: mode }) }));
      setSaved("✅ Saved");
    } catch {
      setSaved("❌ Could not save");
    }
    setTimeout(() => setSaved(""), 2500);
  };

  const save = async () => {
    try {
      setS(await api<Settings>("/settings", { method: "PUT", body: JSON.stringify(s) }));
      setSaved("✅ Saved");
    } catch {
      setSaved("❌ Could not save");
    }
    setTimeout(() => setSaved(""), 2500);
  };

  return (
    <div className="settings">
      <section className="card">
        <h2>How much should I do by myself?</h2>
        <div className="modes">
          {MODES.map(([mode, icon, name, text]) => (
            <button key={mode} className={s.mode === mode ? "mode active" : "mode"} onClick={() => pickMode(mode)}>
              <b>{icon} {name}</b><span>{text}</span>
            </button>
          ))}
        </div>
        {s.mode === "custom" && <p className="muted small">Custom: you changed the switches below by hand. Pick a mode to reset them.</p>}
        <p className="muted small">I never send anything you didn't allow: in Autopilot, choosing it is your OK, up to the daily limit below. {saved}</p>
      </section>
      <Learning />
      <BotControls />
      <AppUpdate />
      <PhoneAccess />
      <AiKeys />
      <Appearance />
      <JobFiltersCard />

      <section className="card">
        <h2>Morning routine</h2>
        <label className="toggle"><input type="checkbox" checked={s.dailyRun.enabled} onChange={e => daily({ enabled: e.target.checked })} /> Run every morning by itself</label>
        <label>Time <input type="time" value={s.dailyRun.time} onChange={e => daily({ time: e.target.value })} /></label>
        <label>Jobs to apply to each day (new jobs always come first)
          <input type="number" min={0} max={30} value={s.dailyRun.applications} onChange={e => daily({ applications: Number(e.target.value) })} />
        </label>
        <label>Places I like most (comma separated)
          <input value={s.dailyRun.preferredLocations.join(", ")} onChange={e => daily({ preferredLocations: e.target.value.split(",").map(x => x.trim()) })} />
        </label>
        <label className="toggle"><input type="checkbox" checked={s.dailyRun.pick === "you"} onChange={e => daily({ pick: e.target.checked ? "you" : "app" })} /> I pick the jobs myself on Today (the morning routine only finds them)</label>
        <label>Lowest match score I apply to (0 = any): <b>{s.dailyRun.minScore}</b>
          <input type="range" min={0} max={90} step={5} value={s.dailyRun.minScore} onChange={e => daily({ minScore: Number(e.target.value) })} />
        </label>
        <label>How many of the daily jobs should be in those places: <b>{Math.round(s.dailyRun.preferredShare * 100)}%</b>
          <input type="range" min={0} max={100} step={10} value={Math.round(s.dailyRun.preferredShare * 100)} onChange={e => daily({ preferredShare: Number(e.target.value) / 100 })} />
        </label>
      </section>

      <section className="card">
        <h2>Sending by myself</h2>
        <label className="toggle"><input type="checkbox" checked={s.autoSubmit.testMode} onChange={e => auto({ testMode: e.target.checked })} /> 🧪 Test mode: fill forms but never send anything by myself (also Apply in Manual and Workday Submit)</label>
        <label className="toggle"><input type="checkbox" checked={s.autoSubmit.greenhouse} onChange={e => auto({ greenhouse: e.target.checked })} /> Send Greenhouse applications when everything is filled</label>
        <label className="toggle"><input type="checkbox" checked={s.autoSubmit.workday} onChange={e => auto({ workday: e.target.checked })} /> Press Submit on Workday for me (in your browser, under your name) when nothing is red. Off: you press Submit yourself</label>
        <label>Most applications sent by myself per day (each platform)
          <input type="number" min={0} max={30} value={s.autoSubmit.dailyCap} onChange={e => auto({ dailyCap: Number(e.target.value) })} />
        </label>
      </section>

      <GmailCard />

      <LiveDemo />
      <ReportProblem />
      <AboutApp />

      <div className="row">
        <button className="primary" onClick={save}>Save</button>
        <span>{saved}</span>
      </div>
    </div>
  );
}

// "Report a problem": the user writes down each problem; "Save report"
// downloads just those (plus the app version and system) to attach to a
// GitHub issue. Kept in this browser until saved.
type Problem = { where: string; what: string; link: string; at: string };
const PLACES = ["Installing", "Today / job list", "Greenhouse", "Lever", "Workday", "Ashby", "A company's own site", "Gmail", "Phone", "Something else"];

function ReportProblem() {
  const [list, setList] = useState<Problem[]>(() => JSON.parse(localStorage.getItem("problems") ?? "[]"));
  const [where, setWhere] = useState(PLACES[0]!);
  const [what, setWhat] = useState("");
  const [link, setLink] = useState("");
  const [message, setMessage] = useState("");
  const keep = (next: Problem[]) => { setList(next); localStorage.setItem("problems", JSON.stringify(next)); };

  const add = () => {
    keep([...list, { where, what: what.trim(), link: link.trim(), at: new Date().toLocaleString() }]);
    setWhat(""); setLink(""); setMessage("");
  };
  const save = async () => {
    const version = await api<{ current: string | null }>("/update").then(r => r.current?.slice(0, 7) ?? "unknown").catch(() => "unknown");
    const text = [
      `CS Basher problem report (version ${version}, ${navigator.platform})`,
      "",
      ...list.map((p, i) => [`${i + 1}. ${p.where} (${p.at})`, `   ${p.what.replace(/\n/g, "\n   ")}`, p.link ? `   Job: ${p.link}` : ""].filter(Boolean).join("\n"))
    ].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    a.download = `cs-basher-problems-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
    keep([]);
    setMessage("Saved to your Downloads. Attach it to a new issue on GitHub.");
  };

  return (
    <section className="card">
      <h2>Something not working?</h2>
      <p className="muted">Write down each problem. Then save the report and attach it to a new issue on GitHub.</p>
      <div className="report-form">
        <select value={where} onChange={e => setWhere(e.target.value)}>{PLACES.map(p => <option key={p}>{p}</option>)}</select>
        <textarea rows={3} value={what} onChange={e => setWhat(e.target.value)} placeholder="What happened? What did you expect?" />
        <input value={link} onChange={e => setLink(e.target.value)} placeholder="Job link (optional)" />
        <button onClick={add} disabled={!what.trim()}>+ Add problem</button>
      </div>
      {list.length > 0 && (
        <ol className="small">
          {list.map((p, i) => <li key={i}><b>{p.where}:</b> {p.what} <a href="#" onClick={e => { e.preventDefault(); keep(list.filter((_, j) => j !== i)); }}>remove</a></li>)}
        </ol>
      )}
      <div className="row">
        <button className="primary" onClick={save} disabled={!list.length}>📄 Save report ({list.length})</button>
        <a href="https://github.com/Kostia20034/Job-Search/issues/new?template=problem.yml" target="_blank" rel="noopener">Open a new issue ↗</a>
      </div>
      {message && <p className="muted small">{message}</p>}
    </section>
  );
}

type UpdateInfo = { running: boolean; step: string; message: string; current: string | null; latest: string | null; available: boolean; clone: boolean; error?: string };

// Update: the newest version from GitHub; keeps the user's data
function AppUpdate() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [message, setMessage] = useState("");
  const load = () => api<UpdateInfo>("/update").then(setInfo).catch(() => {});
  useEffect(() => { load(); }, []);
  // While it runs: check every 3 seconds; the app restarts at the end
  useEffect(() => {
    if (!info?.running) return;
    const timer = setInterval(load, 3000);
    return () => clearInterval(timer);
  }, [info?.running]);

  const update = async () => {
    if (!confirm("Update the app now? It takes a few minutes and restarts the app. Your profile, answers, keys and applications are kept.")) return;
    const r = await api<{ ok: boolean; message: string }>("/update", { method: "POST" }).catch(() => ({ ok: false, message: "Can't reach the app." }));
    setMessage(r.message);
    load();
  };
  if (!info) return null;
  const short = (v: string | null) => v ? v.slice(0, 7) : "unknown";
  return (
    <section className="card">
      <h2>Updates</h2>
      {info.running ? <p>⏳ {info.step || "Updating"}…</p>
        : info.error ? <p className="muted">{info.error}</p>
        : info.available ? <p>A new version is ready ({short(info.latest)}; you have {short(info.current)}).</p>
        : <p className="ok">✓ You have the newest version ({short(info.current)}).</p>}
      {!info.running && info.available && <button className="primary" onClick={update}>⬇️ Update now</button>}
      {(message || info.message) && !info.running && <p className="muted small">{info.message || message}</p>}
      <p className="muted small">Your profile, answers, keys, resume and applications are never changed by an update.</p>
    </section>
  );
}

