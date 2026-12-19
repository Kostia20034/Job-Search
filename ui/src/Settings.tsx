import { useEffect, useState } from "react";
import { AiKeys } from "./Keys";
import { ReportProblem } from "./Report";
import { GmailCard } from "./Gmail";
import { JobFiltersCard } from "./JobFilters";
import { themeChoice, setTheme, type ThemeChoice } from "./theme";
import { api, currentToken, type Settings } from "./api";

type Result = { ok?: boolean; started?: boolean; message: string };
// The morning routine, now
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
      <h2>Run it now</h2>
      <div className="row">
        <button onClick={() => press("/run/daily", "Run the morning routine now? It finds new jobs and prepares applications.")}>Run morning routine now</button>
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

export default function SettingsScreen() {
  const [s, setS] = useState<Settings | null>(null);
  const [saved, setSaved] = useState("");

  useEffect(() => { api<Settings>("/settings").then(setS).catch(() => setSaved("Can't load settings.")); }, []);

  if (!s) return <div className="muted">{saved || "Loading…"}</div>;

  const daily = (patch: Partial<Settings["dailyRun"]>) => setS({ ...s, dailyRun: { ...s.dailyRun, ...patch } });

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
        <label>Places I like most (comma separated; jobs there get a higher match score)
          <input value={s.dailyRun.preferredLocations.join(", ")} onChange={e => daily({ preferredLocations: e.target.value.split(",").map(x => x.trim()) })} />
        </label>
        <label>Lowest match score I apply to (0 = any): <b>{s.dailyRun.minScore}</b>
          <input type="range" min={0} max={90} step={5} value={s.dailyRun.minScore} onChange={e => daily({ minScore: Number(e.target.value) })} />
        </label>
        <label>Oldest job I pick, in days since it was posted (0 = any age)
          <input type="number" min={0} max={365} value={s.dailyRun.maxAgeDays} onChange={e => daily({ maxAgeDays: Number(e.target.value) })} />
        </label>
        <p className="muted small">On days with few new jobs I pick fewer instead of filling up with old ones.</p>
        <label className="toggle"><input type="checkbox" checked={s.autoSend} onChange={e => setS({ ...s, autoSend: e.target.checked })} /> <b>Send finished applications for me</b></label>
        <p className="muted small">On: Greenhouse applications with every field filled go out after 1 minute (Cancel on Today), and I press Submit on Workday; at most 10 a day each. Off: I fill them, you send them. Lever and company sites: you always press Submit.</p>
      </section>

      <GmailCard />

      <ReportProblem />

      <div className="row">
        <button className="primary" onClick={save}>Save</button>
        <span>{saved}</span>
      </div>
    </div>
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

