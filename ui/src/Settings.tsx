/*
 * The Settings screen
 *
 * In plain words: updates, phone, AI keys, look, email and reporting a problem, each on its own
 * card.
 */

import { useEffect, useState } from "react";
import { AiKeys } from "./Keys";
import { ReportProblem } from "./Report";
import { GmailCard } from "./Gmail";
import { themeChoice, setTheme, type ThemeChoice } from "./theme";
import { api, currentToken } from "./api";

// Light, dark, or as the system
function Appearance() {
  const [choice, setChoice] = useState<ThemeChoice>(themeChoice());
  const pick = (c: ThemeChoice) => {
    setTheme(c);
    setChoice(c);
  };
  return (
    <section className="card">
      <h2>Appearance</h2>
      <div className="chips segmented">
        {(["system", "light", "dark"] as const).map(c => (
          <button key={c} className={choice === c ? "chip active" : "chip"} onClick={() => pick(c)}>
            {c === "system" ? "Same as device" : c === "light" ? "Light" : "Dark"}
          </button>
        ))}
      </div>
    </section>
  );
}

// How far the phone setup is
type Phone = { installed: boolean; signedIn: boolean; host: string | null; on: boolean; message?: string };

// The app on the phone, through the user's private Tailscale network
function PhoneAccess() {
  const [phone, setPhone] = useState<Phone | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api<Phone>("/phone")
      .then(setPhone)
      .catch(() => {});
  }, []);
  if (!phone) return null;

  const turnOn = async () => {
    setBusy(true);
    setPhone(
      await api<Phone>("/phone", { method: "POST" }).catch(() => ({
        ...phone,
        message: "Something went wrong."
      }))
    );
    setBusy(false);
  };
  const link =
    phone.on && phone.host ? `https://${phone.host}/#key=${encodeURIComponent(currentToken())}` : "";

  return (
    <section className="card">
      <h2>Use it on your phone</h2>
      {phone.on ? (
        <>
          <p>
            Phone access is on. Open this link on your phone (send it to yourself), then{" "}
            <b>Add to Home screen</b>.
          </p>
          <div className="row">
            <button
              className="primary"
              onClick={() => {
                void navigator.clipboard.writeText(link);
                setCopied(true);
              }}
            >
              {copied ? "Copied" : "Copy phone link"}
            </button>
            <span className="muted small">The link contains your app key: keep it to yourself.</span>
          </div>
        </>
      ) : (
        <>
          <ol className="plain-steps">
            <li>
              Install <b>Tailscale</b> (free) on this PC and on your phone, and sign in with the same account
              on both.{phone.installed ? " ✓ Installed on this PC" : ""}
            </li>
            <li>Press the button. Only your own devices can open the app; nothing is put on the internet.</li>
          </ol>
          <div className="row">
            <button className="primary" disabled={busy || !phone.installed} onClick={turnOn}>
              {busy ? "Turning on…" : "Turn on phone access"}
            </button>
            {!phone.installed && (
              <a href="https://tailscale.com/download" target="_blank" rel="noopener">
                Get Tailscale
              </a>
            )}
          </div>
        </>
      )}
      {phone.message && <p className="warn">{phone.message}</p>}
    </section>
  );
}

// All cards, in order
export default function SettingsScreen() {
  return (
    <div className="settings">
      <AppUpdate />
      <PhoneAccess />
      <AiKeys />
      <Appearance />

      <GmailCard />

      <ReportProblem />
    </div>
  );
}

// Whether there is a newer version
type UpdateInfo = {
  running: boolean;
  step: string;
  message: string;
  current: string | null;
  latest: string | null;
  available: boolean;
  clone: boolean;
  error?: string;
};

// Update: the newest version from GitHub; keeps the user's data
function AppUpdate() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [message, setMessage] = useState("");
  const load = () =>
    api<UpdateInfo>("/update")
      .then(setInfo)
      .catch(() => {});
  useEffect(() => {
    load();
  }, []);
  // While it runs: check every 3 seconds; the app restarts at the end
  useEffect(() => {
    if (!info?.running) return;
    const timer = setInterval(load, 3000);
    return () => clearInterval(timer);
  }, [info?.running]);

  const update = async () => {
    if (
      !confirm(
        "Update the app now? It takes a few minutes and restarts the app. Your profile, answers, keys and applications are kept."
      )
    )
      return;
    const r = await api<{ ok: boolean; message: string }>("/update", { method: "POST" }).catch(() => ({
      ok: false,
      message: "Can't reach the app."
    }));
    setMessage(r.message);
    load();
  };
  if (!info) return null;
  const short = (v: string | null) => (v ? v.slice(0, 7) : "unknown");
  return (
    <section className="card">
      <h2>Updates</h2>
      {info.running ? (
        <p>⏳ {info.step || "Updating"}…</p>
      ) : info.error ? (
        <p className="muted">{info.error}</p>
      ) : info.available ? (
        <p>
          A new version is ready ({short(info.latest)}; you have {short(info.current)}).
        </p>
      ) : (
        <p className="ok">✓ You have the newest version ({short(info.current)}).</p>
      )}
      {!info.running && info.available && (
        <button className="primary" onClick={update}>
          ⬇️ Update now
        </button>
      )}
      {(message || info.message) && !info.running && <p className="muted small">{info.message || message}</p>}
      <p className="muted small">
        Your profile, answers, keys, resume and applications are never changed by an update.
      </p>
    </section>
  );
}
