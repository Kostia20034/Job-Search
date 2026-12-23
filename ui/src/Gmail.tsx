/*
 * Connecting Gmail
 *
 * In plain words: the card in Settings where the user can connect or disconnect their email.
 */

import { useEffect, useState } from "react";
import { api } from "./api";

// Whether Gmail can be connected, is connected, and with which address
type GmailStatus = { available: boolean; connected: boolean; email: string | null };

// Settings: connect Gmail (optional, read-only) for Workday sign-up links
// and company replies
export function GmailCard() {
  const [status, setStatus] = useState<GmailStatus | null>(null);
  const [message, setMessage] = useState("");
  const [waiting, setWaiting] = useState(false);
  const load = () =>
    api<GmailStatus>("/gmail")
      .then(setStatus)
      .catch(() => {});
  useEffect(() => {
    void load();
  }, []);
  // After Google's page: notice the connection by itself
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(async () => {
      const s = await api<GmailStatus>("/gmail").catch(() => null);
      if (s?.connected) {
        setStatus(s);
        setWaiting(false);
        setMessage("");
      }
    }, 3000);
    const stop = setTimeout(() => setWaiting(false), 10 * 60_000);
    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
  }, [waiting]);

  const connect = async () => {
    const r = await api<{ ok: boolean; url?: string; message?: string }>("/gmail/connect", {
      method: "POST"
    }).catch(
      () =>
        ({ ok: false, message: "Can't reach the app." }) as { ok: boolean; url?: string; message?: string }
    );
    if (!r.ok || !r.url) {
      setMessage(r.message ?? "Couldn't start.");
      return;
    }
    window.open(r.url, "_blank");
    setWaiting(true);
    setMessage(
      "Google's page opened: pick your Gmail and press Allow. If Google says the app isn't verified, press Advanced → Go to CS Basher."
    );
  };
  const disconnect = async () => {
    if (
      !confirm(
        "Disconnect Gmail? I'll stop reading sign-up links and replies, and Google forgets the access."
      )
    )
      return;
    await api("/gmail/disconnect", { method: "POST" }).catch(() => {});
    setMessage("Gmail disconnected.");
    void load();
  };

  if (!status) return null;
  return (
    <section className="card">
      <h2>Email (optional)</h2>
      <p className="muted">
        Connect Gmail and I read, only, the emails that matter: Workday sign-up links and company replies
        (interview, test, rejection, offer). I never send, change or delete email, and nothing leaves this
        computer. Without it, type codes in the box that appears here and mark replies yourself in
        Applications.
      </p>
      {status.connected ? (
        <div className="row">
          <span>Gmail connected{status.email ? `: ${status.email}` : ""}</span>
          <button className="ghost" onClick={disconnect}>
            Disconnect
          </button>
        </div>
      ) : status.available ? (
        <div className="row">
          <button className="primary" disabled={waiting} onClick={connect}>
            {waiting ? "Waiting for Google…" : "Connect Gmail"}
          </button>
        </div>
      ) : (
        <p className="small muted">Gmail sign-in isn't set up in this copy of the app.</p>
      )}
      {message && <p className="small muted">{message}</p>}
    </section>
  );
}
