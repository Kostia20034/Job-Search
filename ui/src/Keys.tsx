import { useEffect, useState } from "react";
import { api } from "./api";

// Free AI keys and the optional Telegram bot, entered here instead of
// in backend/.env. Each key is tested before it is saved; saved keys
// are never shown again.

export type KeyStatus = { groq: boolean; gemini: boolean; telegram: boolean; telegramConnected: boolean; gmail: boolean };
type SaveResult = { saved: number; wrong: string[]; status: KeyStatus };

// The bot reads keys when it starts: restart, then wait until it answers
async function restartAndWait(): Promise<boolean> {
  const result = await api<{ ok: boolean }>("/run/restart", { method: "POST" }).catch(() => ({ ok: false }));
  if (!result.ok) return false;
  await new Promise(r => setTimeout(r, 4000));
  for (let i = 0; i < 40; i++) {
    if (await api("/keys").then(() => true, () => false)) return true;
    await new Promise(r => setTimeout(r, 1000));
  }
  return false;
}

export function AiKeys({ onSaved }: { onSaved?: (status: KeyStatus) => void }) {
  const [status, setStatus] = useState<KeyStatus | null>(null);
  const [groq, setGroq] = useState("");
  const [gemini, setGemini] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => { api<KeyStatus>("/keys").then(setStatus).catch(() => {}); }, []);

  const save = async () => {
    setMessage("Checking the key…");
    const result = await api<SaveResult>("/keys", { method: "POST", body: JSON.stringify({ groq, gemini }) })
      .catch(() => null);
    if (!result) return setMessage("Can't reach the app.");
    setStatus(result.status);
    if (result.wrong.length) return setMessage(`That ${result.wrong.join(" and ")} key didn't work. Copy it again, whole.`);
    if (!result.saved) return setMessage("Paste a key first.");
    setGroq(""); setGemini("");
    setMessage("✓ Works. Restarting the app to use it…");
    const back = await restartAndWait();
    setMessage(back ? "✓ Ready. The AI is on." : "✓ Saved. Restart the app to start using it.");
    onSaved?.(result.status);
  };

  return (
    <section className="card">
      <h2>AI key <span className="muted small">free</span></h2>
      <p className="muted">The AI drafts answers and cover letters. Get a free key (sign in with Google), copy it and paste it here. One is enough; the second is a backup.</p>
      <div className="grid2">
        <label>Groq key {status?.groq && <span className="ok">✓ saved</span>}
          <input type="password" value={groq} onChange={e => setGroq(e.target.value)} placeholder={status?.groq ? "Saved. Paste a new one to replace" : "gsk_…"} />
          <a href="https://console.groq.com/keys" target="_blank" rel="noopener">Get a Groq key ↗</a>
        </label>
        <label>Gemini key {status?.gemini && <span className="ok">✓ saved</span>}
          <input type="password" value={gemini} onChange={e => setGemini(e.target.value)} placeholder={status?.gemini ? "Saved. Paste a new one to replace" : "AIza…"} />
          <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Get a Gemini key ↗</a>
        </label>
      </div>
      <div className="row">
        <button className="primary" onClick={save} disabled={!groq.trim() && !gemini.trim()}>Test and save</button>
        <span className="muted">{message}</span>
      </div>
    </section>
  );
}

export function TelegramKey() {
  const [status, setStatus] = useState<KeyStatus | null>(null);
  const [token, setToken] = useState("");
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");

  const load = () => api<KeyStatus>("/keys").then(setStatus).catch(() => {});
  useEffect(() => { load(); }, []);

  const save = async () => {
    setMessage("Checking…");
    const result = await api<SaveResult>("/keys", { method: "POST", body: JSON.stringify({ telegram: token }) }).catch(() => null);
    if (!result) return setMessage("Can't reach the app.");
    if (result.wrong.length) return setMessage("That token didn't work. Copy the whole line BotFather sent (numbers:letters).");
    setToken("");
    setMessage("✓ Works. Restarting…");
    await restartAndWait();
    setMessage("");
    load();
  };

  const pair = async () => {
    const result = await api<{ code: string }>("/keys/telegram-code", { method: "POST" }).catch(() => null);
    if (result) setCode(result.code);
  };

  if (!status) return null;

  return (
    <section className="card">
      <h2>Telegram <span className="muted small">optional</span></h2>
      <p className="muted">Get updates on your phone: replies from companies, the morning summary, problems.</p>
      {status.telegramConnected ? <p className="ok">✓ Connected.</p> : !status.telegram ? (
        <>
          <ol className="plain-steps">
            <li>In Telegram, open <a href="https://t.me/BotFather" target="_blank" rel="noopener">@BotFather</a>, send <b>/newbot</b> and pick any name.</li>
            <li>It answers with a token like <code>123456:ABC…</code>. Paste it here.</li>
          </ol>
          <div className="row">
            <input type="password" value={token} onChange={e => setToken(e.target.value)} placeholder="Bot token" style={{ flex: 1 }} />
            <button className="primary" onClick={save} disabled={!token.trim()}>Test and save</button>
          </div>
        </>
      ) : (
        <>
          <p>Last step: open your new bot in Telegram and send it this code.</p>
          <div className="row">
            {code ? <span className="pair-code">{code}</span> : <button className="primary" onClick={pair}>Show my code</button>}
            {code && <button onClick={load}>I sent it</button>}
          </div>
          {code && <p className="muted small">The code works for 15 minutes. The bot restarts by itself once it gets it.</p>}
        </>
      )}
      {message && <p className="muted">{message}</p>}
    </section>
  );
}
