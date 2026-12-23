/*
 * Entering the AI keys
 *
 * In plain words: the card where the user pastes the free keys for the AI services.
 */

import { useEffect, useState } from "react";
import { api } from "./api";
import { restartApp } from "./Restart";

// Free AI keys, entered here instead of
// in backend/.env. Each key is tested before it is saved; saved keys
// are never shown again.

// Which keys are set
export type KeyStatus = { groq: boolean; gemini: boolean; gmail: boolean };
type SaveResult = { saved: number; wrong: string[]; status: KeyStatus };

// The card itself
export function AiKeys({ onSaved }: { onSaved?: (status: KeyStatus) => void }) {
  const [status, setStatus] = useState<KeyStatus | null>(null);
  const [groq, setGroq] = useState("");
  const [gemini, setGemini] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    api<KeyStatus>("/keys")
      .then(setStatus)
      .catch(() => {});
  }, []);

  const save = async () => {
    setMessage("Checking the key…");
    const result = await api<SaveResult>("/keys", {
      method: "POST",
      body: JSON.stringify({ groq, gemini })
    }).catch(() => null);
    if (!result) return setMessage("Can't reach the app.");
    setStatus(result.status);
    if (result.wrong.length)
      return setMessage(`That ${result.wrong.join(" and ")} key didn't work. Copy it again, whole.`);
    if (!result.saved) return setMessage("Paste a key first.");
    setGroq("");
    setGemini("");
    setMessage("✓ Works. Restarting the app to use it…");
    // The bot reads keys when it starts
    const back = (await restartApp()) === null;
    setMessage(back ? "✓ Ready. The AI is on." : "✓ Saved. Restart the app to start using it.");
    onSaved?.(result.status);
  };

  return (
    <section className="card">
      <h2>
        AI key <span className="muted small">free</span>
      </h2>
      <p className="muted">
        The AI drafts answers and cover letters. Get a free key (sign in with Google), copy it and paste it
        here. One is enough; the second is a backup.
      </p>
      <div className="grid2">
        <label>
          Groq key {status?.groq && <span className="ok">✓ saved</span>}
          <input
            type="password"
            value={groq}
            onChange={e => setGroq(e.target.value)}
            placeholder={status?.groq ? "Saved. Paste a new one to replace" : "gsk_…"}
          />
          <a href="https://console.groq.com/keys" target="_blank" rel="noopener">
            Get a Groq key ↗
          </a>
        </label>
        <label>
          Gemini key {status?.gemini && <span className="ok">✓ saved</span>}
          <input
            type="password"
            value={gemini}
            onChange={e => setGemini(e.target.value)}
            placeholder={status?.gemini ? "Saved. Paste a new one to replace" : "AIza…"}
          />
          <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">
            Get a Gemini key ↗
          </a>
        </label>
      </div>
      <div className="row">
        <button className="primary" onClick={save} disabled={!groq.trim() && !gemini.trim()}>
          Test and save
        </button>
        <span className="muted">{message}</span>
      </div>
    </section>
  );
}
