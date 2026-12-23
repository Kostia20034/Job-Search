/*
 * "Something not working?"
 *
 * In plain words: a text box to tell the maker of the app about a problem.
 */

import { useState } from "react";
import { api } from "./api";
import { REPORT_KEY } from "./reportKey";

// "Something not working?": one text box and Send. The report goes from
// this page to the form service, which emails it to the app's owner.
// Only what is shown here is sent; nothing from the profile.
export function ReportProblem() {
  const [what, setWhat] = useState("");
  const [link, setLink] = useState("");
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState("");

  const reportFields = async (): Promise<Record<string, string>> => {
    const version = await api<{ current: string | null }>("/update")
      .then(r => r.current?.slice(0, 7) ?? "unknown")
      .catch(() => "unknown");
    return {
      message: what.trim(),
      ...(link.trim() ? { job: link.trim() } : {}),
      version,
      system: /Mac/i.test(navigator.platform) ? "Mac" : "Windows"
    };
  };

  const copy = async () => {
    const text = Object.entries(await reportFields())
      .map(([name, value]) => `${name}: ${value}`)
      .join("\n");
    await navigator.clipboard.writeText(text).then(
      () => setMessage("Copied. Paste it into a message to whoever shared the app with you."),
      () => setMessage("Couldn't copy. Select the text and copy it by hand.")
    );
  };

  const send = async () => {
    setSending(true);
    setMessage("");
    try {
      const form = new FormData();
      form.set("access_key", REPORT_KEY);
      form.set("subject", "CS Basher problem report");
      for (const [name, value] of Object.entries(await reportFields())) form.set(name, value);
      const response = await fetch("https://api.web3forms.com/submit", {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(20_000)
      });
      const answer = await response.json().catch(() => null);
      if (!response.ok || answer?.success !== true) throw new Error("not sent");
      setWhat("");
      setLink("");
      setMessage("Sent. Thank you!");
    } catch {
      // The text stays until it is really sent
      setMessage("It wasn't sent. Your text is still here: try again in a minute, or press Copy.");
    }
    setSending(false);
  };

  return (
    <section className="card">
      <h2>Something not working?</h2>
      <div className="report-form">
        <textarea
          rows={3}
          maxLength={4000}
          value={what}
          onChange={e => setWhat(e.target.value)}
          placeholder="What happened? What did you expect?"
          aria-label="What happened"
        />
        <input
          value={link}
          maxLength={500}
          onChange={e => setLink(e.target.value)}
          placeholder="Job link (optional)"
          aria-label="Job link"
        />
      </div>
      <div className="row">
        {REPORT_KEY && (
          <button className="primary" onClick={send} disabled={!what.trim() || sending}>
            {sending ? "Sending…" : "Send"}
          </button>
        )}
        <button onClick={copy} disabled={!what.trim()}>
          Copy
        </button>
        {message && (
          <span className="small" role="status">
            {message}
          </span>
        )}
      </div>
      <p className="muted small">
        {REPORT_KEY
          ? "Goes to the app's owner by email, through web3forms.com: your text, the job link, the app version, and Windows or Mac."
          : "Copies your text, the job link, the app version, and Windows or Mac."}{" "}
        Don't write passwords or personal details.
      </p>
    </section>
  );
}
