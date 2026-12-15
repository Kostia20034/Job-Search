import { useEffect, useState } from "react";
import { api, IS_DEMO } from "./api";
import Stats from "./Stats";

// The phone view: notifications and stats only (applying needs the PC
// and its Chrome extension). Opened through phone access, not on the PC.
// (On the PC, ?phone shows this view for a check.)
// (The demo website runs on any web address and shows the full app)
export const isPhoneView = () => !IS_DEMO &&
  (!["127.0.0.1", "localhost"].includes(location.hostname) || new URLSearchParams(location.search).has("phone"));

type Note = { id: number; kind: string; title: string; body: string; createdAt: string };
const ICON: Record<string, string> = { morning: "☀️", ready: "✅", issue: "🐞", reply: "📬", sent: "📤", code: "🔑" };

const keyBytes = (base64: string) => {
  const raw = atob((base64 + "=".repeat((4 - base64.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
};
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const installed = () => matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;

// "Turn on notifications" for this phone
function PushSwitch() {
  const [state, setState] = useState<"checking" | "on" | "off" | "unsupported" | "install" | "blocked">("checking");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      if (isIos() && !installed()) return setState("install");
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !window.isSecureContext) return setState("unsupported");
      if (Notification.permission === "denied") return setState("blocked");
      const reg = await navigator.serviceWorker.register("/sw.js");
      setState(await reg.pushManager.getSubscription() ? "on" : "off");
    })().catch(() => setState("unsupported"));
  }, []);

  const turnOn = async () => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.register("/sw.js");
      if (await Notification.requestPermission() !== "granted") { setState("blocked"); return; }
      const { key } = await api<{ key: string }>("/push/key");
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
      await api("/push/subscribe", { method: "POST", body: JSON.stringify(sub.toJSON()) });
      setState("on");
    } catch {
      setState("unsupported");
    } finally {
      setBusy(false);
    }
  };
  const turnOff = async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await api("/push/unsubscribe", { method: "POST", body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
    setState("off");
  };

  if (state === "checking") return null;
  return (
    <section className="card phone-push">
      {state === "on" && <div className="row"><span>🔔 Notifications are on for this phone</span><button className="ghost" onClick={turnOff}>Turn off</button></div>}
      {state === "off" && <><p>Get a notification when a company replies, the morning summary is ready, your applications are prepared, or the app sent something.</p><button className="primary" disabled={busy} onClick={turnOn}>🔔 Turn on notifications</button></>}
      {state === "install" && <p>To get notifications on an iPhone, add this app to your Home Screen first: tap <b>Share</b> → <b>Add to Home Screen</b>, then open it from there (iOS 16.4 or newer).</p>}
      {state === "blocked" && <p>Notifications are blocked for this site. Allow them in your phone's settings for this app, then come back.</p>}
      {state === "unsupported" && <p className="muted">This browser can't show notifications from the app. On Android use Chrome; on iPhone add the app to the Home Screen.</p>}
    </section>
  );
}

function Notifications() {
  const [notes, setNotes] = useState<Note[] | null>(null);
  useEffect(() => {
    const load = () => api<{ notifications: Note[] }>("/notifications").then(r => setNotes(r.notifications)).catch(() => {});
    load();
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <PushSwitch />
      {notes === null ? <p className="muted">Loading…</p> : notes.length === 0 ? (
        <p className="muted">Nothing yet. The morning summary, company replies and sent applications show up here.</p>
      ) : (
        <ul className="notes">
          {notes.map(n => (
            <li key={n.id} className="card">
              <div className="note-head"><span>{ICON[n.kind] ?? "•"} <b>{n.title}</b></span><span className="muted small">{new Date(n.createdAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span></div>
              {n.body && <p className="small" style={{ whiteSpace: "pre-line", margin: "4px 0 0" }}>{n.body}</p>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function PhoneApp() {
  const [tab, setTab] = useState<"notifications" | "stats">("notifications");
  return (
    <div className="phone-app">
      <header className="phone-top">
        <div className="logo">CS<span>Basher</span></div>
        <div className="chips segmented">
          <button className={tab === "notifications" ? "chip active" : "chip"} onClick={() => setTab("notifications")}>Notifications</button>
          <button className={tab === "stats" ? "chip active" : "chip"} onClick={() => setTab("stats")}>Stats</button>
        </div>
      </header>
      <main>{tab === "notifications" ? <Notifications /> : <Stats phone />}</main>
      <p className="muted small phone-foot">Applying happens on your PC.</p>
    </div>
  );
}
