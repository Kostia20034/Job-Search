import { useEffect, useState } from "react";
import { api } from "./api";

type GmailStatus = { available: boolean; connected: boolean; email: string | null };

// Settings: connect Gmail (optional, read-only) for verification codes
// and company replies
export function GmailCard() {
  const [status, setStatus] = useState<GmailStatus | null>(null);
  const [message, setMessage] = useState("");
  const [waiting, setWaiting] = useState(false);
  const load = () => api<GmailStatus>("/gmail").then(setStatus).catch(() => {});
  useEffect(() => { void load(); }, []);
  // After Google's page: notice the connection by itself
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(async () => {
      const s = await api<GmailStatus>("/gmail").catch(() => null);
      if (s?.connected) { setStatus(s); setWaiting(false); setMessage(""); }
    }, 3000);
    const stop = setTimeout(() => setWaiting(false), 10 * 60_000);
    return () => { clearInterval(timer); clearTimeout(stop); };
  }, [waiting]);

  const connect = async () => {
    const r = await api<{ ok: boolean; url?: string; message?: string }>("/gmail/connect", { method: "POST" })
      .catch(() => ({ ok: false, message: "Can't reach the app." }) as { ok: boolean; url?: string; message?: string });
    if (!r.ok || !r.url) { setMessage(r.message ?? "Couldn't start."); return; }
    window.open(r.url, "_blank");
    setWaiting(true);
    setMessage("Google's page opened: pick your Gmail and press Allow. If Google says the app isn't verified, press Advanced → Go to AI Job Hunter.");
  };
  const disconnect = async () => {
    if (!confirm("Disconnect Gmail? I'll stop reading codes and replies, and Google forgets the access.")) return;
    await api("/gmail/disconnect", { method: "POST" }).catch(() => {});
    setMessage("Gmail disconnected.");
    void load();
  };

  if (!status) return null;
  return (
    <section className="card">
      <h2>Email (optional)</h2>
      <p className="muted">Connect Gmail and I read, only, the emails that matter: verification codes (Greenhouse, Workday) and company replies (interview, test, rejection, offer). I never send, change or delete email, and nothing leaves this computer. Without it, type codes in the box that appears here and mark replies yourself in Applications.</p>
      {status.connected ? (
        <div className="row">
          <span>✅ Gmail connected{status.email ? `: ${status.email}` : ""}</span>
          <button className="ghost" onClick={disconnect}>Disconnect</button>
        </div>
      ) : status.available ? (
        <div className="row">
          <button className="primary" disabled={waiting} onClick={connect}>{waiting ? "Waiting for Google…" : "Connect Gmail"}</button>
        </div>
      ) : (
        <p className="small muted">Gmail sign-in isn't set up in this copy of the app.</p>
      )}
      {message && <p className="small muted">{message}</p>}
    </section>
  );
}

// A verification code the app is waiting for (Greenhouse emailed it
// while sending): typed here, or in Telegram
export function CodeBox() {
  const [codes, setCodes] = useState<{ id: number; company: string; retry: boolean }[]>([]);
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [message, setMessage] = useState<Record<number, string>>({});
  const load = () => api<{ codes: typeof codes }>("/codes").then(r => setCodes(r.codes)).catch(() => {});
  useEffect(() => {
    void load();
    const timer = setInterval(load, 4000);
    return () => clearInterval(timer);
  }, []);
  const send = async (id: number) => {
    const r = await api<{ ok: boolean; message: string }>(`/codes/${id}`, { method: "POST", body: JSON.stringify({ code: typed[id] ?? "" }) })
      .catch(() => ({ ok: false, message: "Can't reach the app." }));
    setMessage(m => ({ ...m, [id]: r.message }));
    if (r.ok) setTimeout(load, 500);
  };
  if (!codes.length) return null;
  return (
    <>
      {codes.map(c => (
        <section key={c.id} className="card code-box">
          <b>📧 {c.retry ? "That code wasn't accepted. " : ""}{c.company} emailed you a verification code</b>
          <p className="muted small">Open the email from Greenhouse, copy the code and paste it here within 10 minutes to finish sending.</p>
          <div className="row">
            <input value={typed[c.id] ?? ""} placeholder="Code from the email" autoFocus
              onChange={e => setTyped(t => ({ ...t, [c.id]: e.target.value }))}
              onKeyDown={e => { if (e.key === "Enter") void send(c.id); }} />
            <button className="primary" onClick={() => send(c.id)}>Send code</button>
          </div>
          {message[c.id] && <p className="small">{message[c.id]}</p>}
        </section>
      ))}
    </>
  );
}
