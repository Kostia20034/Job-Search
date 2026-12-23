/*
 * The Restart button
 *
 * In plain words: restarts the app and loads the page again when it is back.
 */

import { useState } from "react";
import { api } from "./api";

// When the app was started; null when it doesn't answer
const startedAt = () =>
  api<{ startedAt: number }>("/status").then(
    r => r.startedAt,
    () => null
  );

// Restarts the app and waits until the new one answers (it has another
// start time than the old one); null when it's back, else what went wrong
export async function restartApp(): Promise<string | null> {
  const before = await startedAt();
  const r = await api<{ ok: boolean; message: string }>("/run/restart", { method: "POST" }).catch(() => ({
    ok: false,
    message: "Can't reach the app."
  }));
  if (!r.ok) return r.message;
  const until = Date.now() + 120_000;
  while (Date.now() < until) {
    await new Promise(resolve => setTimeout(resolve, 250));
    const now = await startedAt();
    if (now !== null && now !== before) return null;
  }
  return "The app didn't come back. Open it again from the desktop icon.";
}

// Sidebar "Restart app": like reloading a page in the browser
export function RestartButton() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const restart = async () => {
    setBusy(true);
    setProblem("");
    const wrong = await restartApp();
    if (!wrong) {
      location.reload();
      return;
    }
    setProblem(wrong);
    setBusy(false);
  };

  return (
    <>
      <button className="theme-switch side-action" disabled={busy} onClick={restart}>
        <svg
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" />
        </svg>
        <span>{busy ? "Restarting…" : "Restart app"}</span>
      </button>
      {problem && <span className="small problem restart-problem">{problem}</span>}
    </>
  );
}
