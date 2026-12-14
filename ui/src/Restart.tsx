import { useState } from "react";
import { api } from "./api";

// Sidebar "Restart app": restarts the bot (Settings has the same button),
// waits until it answers again, then reloads this page
export function RestartButton() {
  const [state, setState] = useState<"" | "restarting" | "problem">("");
  const [message, setMessage] = useState("");

  const restart = async () => {
    if (!confirm("Restart the app? It's back in about 15 seconds.")) return;
    const r = await api<{ ok: boolean; message: string }>("/run/restart", { method: "POST" })
      .catch(() => ({ ok: false, message: "Can't reach the app." }));
    if (!r.ok) { setState("problem"); setMessage(r.message); return; }
    setState("restarting");
    // Wait for it to go away and come back (at most 2 minutes)
    await new Promise(resolve => setTimeout(resolve, 5000));
    const until = Date.now() + 120_000;
    while (Date.now() < until) {
      if (await api("/account").then(() => true, () => false)) { location.reload(); return; }
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
    setState("problem");
    setMessage("The app didn't come back. Open it again from the desktop icon.");
  };

  return (
    <>
      <button className="theme-switch side-action" disabled={state === "restarting"} onClick={restart} title={message}>
        <span aria-hidden>🔄</span>
        <span>{state === "restarting" ? "Restarting…" : "Restart app"}</span>
      </button>
      {state === "problem" && <span className="small problem restart-problem">{message}</span>}
    </>
  );
}
