import { useState } from "react";
import { api } from "./api";

// Sidebar "Account": your own or the Demo account (a made-up person,
// Alex Rivera, in its own window; nothing is ever submitted there)
export function AccountSwitch({ account }: { account: "me" | "demo" }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const go = async (to: "me" | "demo") => {
    if (to === account || busy) return;
    setBusy(true); setProblem("");
    const r = await api<{ ok: boolean; url?: string; message?: string }>("/account", { method: "POST", body: JSON.stringify({ to }) })
      .catch(() => ({ ok: false, message: "Couldn't switch." }) as { ok: boolean; url?: string; message?: string });
    if (r.ok && r.url) location.href = r.url;
    else { setProblem(r.message ?? "Couldn't switch."); setBusy(false); }
  };
  return (
    <div className="account-switch">
      <span className="small muted">Account</span>
      <div className="chips segmented">
        <button className={account === "me" ? "chip active" : "chip"} onClick={() => go("me")}>Me</button>
        <button className={account === "demo" ? "chip active" : "chip"} onClick={() => go("demo")}>{busy && account === "me" ? "Starting…" : "Demo"}</button>
      </div>
      {problem && <span className="small problem">{problem}</span>}
    </div>
  );
}

export function DemoBanner() {
  return <div className="demo-banner">Demo account · Alex Rivera, a made-up person · forms are filled, nothing is ever submitted</div>;
}
