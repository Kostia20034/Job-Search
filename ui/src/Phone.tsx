/*
 * The app on a phone
 *
 * In plain words: a simple version that only shows notifications. Applying is done on the
 * computer.
 */

import { useEffect, useState } from "react";
import { api } from "./api";

// The phone view: notifications only (applying needs the PC
// and its Chrome extension). Opened through phone access, not on the PC.
// (On the PC, ?phone shows this view for a check.)
export const isPhoneView = () =>
  !["127.0.0.1", "localhost"].includes(location.hostname) ||
  new URLSearchParams(location.search).has("phone");

// One notification
type Note = { id: number; kind: string; title: string; body: string; createdAt: string };

// Turns the key into the form the browser needs
const keyBytes = (base64: string) => {
  const raw = atob(
    (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/")
  );
  return Uint8Array.from(raw, c => c.charCodeAt(0));
};
// True on an iPhone or iPad
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
// True when the app was added to the home screen
const installed = () =>
  matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;

// "Turn on notifications" for this phone
function PushSwitch() {
  const [state, setState] = useState<"checking" | "on" | "off" | "unsupported" | "install" | "blocked">(
    "checking"
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      if (isIos() && !installed()) return setState("install");
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !window.isSecureContext)
        return setState("unsupported");
      if (Notification.permission === "denied") return setState("blocked");
      const reg = await navigator.serviceWorker.register("/sw.js");
      setState((await reg.pushManager.getSubscription()) ? "on" : "off");
    })().catch(() => setState("unsupported"));
  }, []);

  const turnOn = async () => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.register("/sw.js");
      if ((await Notification.requestPermission()) !== "granted") {
        setState("blocked");
        return;
      }
      const { key } = await api<{ key: string }>("/push/key");
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(key)
      });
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
      await api("/push/unsubscribe", {
        method: "POST",
        body: JSON.stringify({ endpoint: sub.endpoint })
      }).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
    setState("off");
  };

  if (state === "checking") return null;
  return (
    <section className="card phone-push">
      {state === "on" && (
        <div className="row">
          <span>Notifications are on for this phone</span>
          <button className="ghost" onClick={turnOff}>
            Turn off
          </button>
        </div>
      )}
      {state === "off" && (
        <>
          <p>
            Get a notification when a company replies, and a short note each morning with new jobs and tests
            due soon.
          </p>
          <button className="primary" disabled={busy} onClick={turnOn}>
            Turn on notifications
          </button>
        </>
      )}
      {state === "install" && (
        <p>
          To get notifications on an iPhone, add this app to your Home Screen first: tap <b>Share</b> →{" "}
          <b>Add to Home Screen</b>, then open it from there (iOS 16.4 or newer).
        </p>
      )}
      {state === "blocked" && (
        <p>
          Notifications are blocked for this site. Allow them in your phone's settings for this app, then come
          back.
        </p>
      )}
      {state === "unsupported" && (
        <p className="muted">
          This browser can't show notifications from the app. On Android use Chrome; on iPhone add the app to
          the Home Screen.
        </p>
      )}
    </section>
  );
}

// The list of messages, refreshed every 30 seconds
function Notifications() {
  const [notes, setNotes] = useState<Note[] | null>(null);
  useEffect(() => {
    const load = () =>
      api<{ notifications: Note[] }>("/notifications")
        .then(r => setNotes(r.notifications))
        .catch(() => {});
    load();
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <PushSwitch />
      {notes === null ? (
        <p className="muted">Loading…</p>
      ) : notes.length === 0 ? (
        <p className="muted">Nothing yet. The morning note and company replies show up here.</p>
      ) : (
        <ul className="notes">
          {notes.map(n => (
            <li key={n.id} className="card">
              <div className="note-head">
                <b>{n.title}</b>
                <span className="muted small">
                  {new Date(n.createdAt).toLocaleString([], {
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit"
                  })}
                </span>
              </div>
              {n.body && (
                <p className="small" style={{ whiteSpace: "pre-line", margin: "4px 0 0" }}>
                  {n.body}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// The whole phone screen
export function PhoneApp() {
  return (
    <div className="phone-app">
      <header className="phone-top">
        <div className="logo">
          CS<span>Basher</span>
        </div>
      </header>
      <main>
        <Notifications />
      </main>
      <p className="muted small phone-foot">Applying happens on your PC.</p>
    </div>
  );
}
