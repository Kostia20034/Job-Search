import { useEffect, useRef, useState } from "react";
import { api, type Settings } from "./api";

// The chat helper (backend: src/assistant/assistant.ts). Opening a
// screen happens right away; any other action is a button to press.

export type Screen = "today" | "applications" | "profile" | "stats" | "settings";
type Action =
  | { type: "open"; screen: Screen }
  | { type: "run"; what: "morning" | "email" | "restart" }
  | { type: "setting"; name: string; value: string | number | boolean }
  | { type: "link"; url: string };
type Message = { role: "user" | "assistant"; text: string; action?: Action | null; done?: string };

const SUGGESTIONS = ["What should I do now?", "How do I set this up?", "How does applying work?", "Why does an application need me?"];
const RUN: Record<string, [string, string]> = {
  morning: ["Run the morning routine", "/run/daily"],
  email: ["Check email for replies", "/run/replies"],
  restart: ["Restart the bot", "/run/restart"]
};
const SETTING: Record<string, string> = {
  mode: "Mode", dailyOn: "Morning routine on", dailyTime: "Morning routine time", dailyCount: "Jobs per day",
  autoSendGreenhouse: "Send Greenhouse by itself", autoSendWorkday: "Send Workday by itself", dailyCap: "Daily sending limit"
};

function actionLabel(a: Action): string {
  if (a.type === "run") return RUN[a.what]![0];
  if (a.type === "setting") return `Set "${SETTING[a.name]}" to ${typeof a.value === "boolean" ? (a.value ? "on" : "off") : a.value}`;
  if (a.type === "link") return `Open ${new URL(a.url).hostname} ↗`;
  return `Go to ${a.screen}`;
}

async function applySetting(name: string, value: string | number | boolean) {
  const s = await api<Settings>("/settings");
  if (name === "mode") {
    await api("/settings", { method: "PUT", body: JSON.stringify({ ...s, setMode: String(value) }) });
    return;
  }
  if (name === "dailyOn") s.dailyRun.enabled = Boolean(value);
  if (name === "dailyTime") s.dailyRun.time = String(value);
  if (name === "dailyCount") s.dailyRun.applications = Number(value);
  if (name === "autoSendGreenhouse") s.autoSubmit.greenhouse = Boolean(value);
  if (name === "autoSendWorkday") s.autoSubmit.workday = Boolean(value);
  if (name === "dailyCap") s.autoSubmit.dailyCap = Number(value);
  await api("/settings", { method: "PUT", body: JSON.stringify(s) });
}

export default function Assistant({ screen, onOpen }: { screen: Screen; onOpen: (s: Screen) => void }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>(() => JSON.parse(sessionStorage.getItem("chat") ?? "[]"));
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    sessionStorage.setItem("chat", JSON.stringify(messages.slice(-30)));
    end.current?.scrollIntoView({ block: "end" });
  }, [messages, open]);

  const send = async (text: string) => {
    if (!text.trim() || busy) return;
    const next: Message[] = [...messages, { role: "user", text: text.trim() }];
    setMessages(next);
    setDraft("");
    setBusy(true);
    const answer = await api<{ reply: string; action: Action | null }>("/assistant", {
      method: "POST",
      body: JSON.stringify({ screen, messages: next.map(({ role, text }) => ({ role, text })) })
    }).catch(() => ({ reply: "I can't reach the app right now. Is it running?", action: null }));
    setBusy(false);
    setMessages([...next, { role: "assistant", text: answer.reply, action: answer.action }]);
    if (answer.action?.type === "open") onOpen(answer.action.screen);
  };

  const run = async (index: number, a: Action) => {
    let done = "✓ Done";
    try {
      if (a.type === "run") await api(RUN[a.what]![1], { method: "POST" });
      if (a.type === "setting") await applySetting(a.name, a.value);
      if (a.type === "link") window.open(a.url, "_blank", "noopener");
      if (a.type === "open") onOpen(a.screen);
    } catch {
      done = "Couldn't do it. Try from the screen itself.";
    }
    setMessages(m => m.map((msg, i) => i === index ? { ...msg, done } : msg));
  };

  return (
    <>
      {!open && <button className="ask" onClick={() => setOpen(true)}>Ask</button>}
      {open && (
        <aside className="chat" role="dialog" aria-label="Assistant">
          <header>
            <b>Assistant</b>
            <span>
              {messages.length > 0 && <button className="link-button" onClick={() => setMessages([])}>Clear</button>}
              <button className="link-button" onClick={() => setOpen(false)} aria-label="Close">✕</button>
            </span>
          </header>
          <div className="chat-body">
            {messages.length === 0 && (
              <div className="chat-hello">
                <p>Hi! Ask me anything about the app, or how to set it up. I can also take you to the right place.</p>
                <div className="chips">{SUGGESTIONS.map(s => <button key={s} className="chip" onClick={() => send(s)}>{s}</button>)}</div>
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={`bubble ${m.role}`}>
                {m.text}
                {m.role === "assistant" && m.action && (
                  <div>{m.done ? <span className="muted small">{m.done}</span>
                    : <button className="small-button primary" onClick={() => run(i, m.action!)}>{actionLabel(m.action)}</button>}</div>
                )}
              </div>
            ))}
            {busy && <div className="bubble assistant typing">…</div>}
            <div ref={end} />
          </div>
          <form className="chat-input" onSubmit={e => { e.preventDefault(); void send(draft); }}>
            <input value={draft} onChange={e => setDraft(e.target.value)} placeholder="Ask a question…" autoFocus />
            <button className="primary" disabled={!draft.trim() || busy}>Send</button>
          </form>
          <p className="chat-note">Your questions go to the free AI service. Never share passwords here.</p>
        </aside>
      )}
    </>
  );
}
