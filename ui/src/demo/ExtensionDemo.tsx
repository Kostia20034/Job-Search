import { useEffect, useRef, useState } from "react";

// Demo website only: what the Chrome extension does on a company's job
// form, shown on a sample form (not a real company's page). The panel
// fills the made-up student's answers one by one, leaves one required
// question for the user, and Submit only explains what would happen.

type Field = { label: string; value: string; kind?: "select" | "textarea" | "file"; options?: string[]; source: string; leave?: boolean };

const FIELDS: Field[] = [
  { label: "First name", value: "Alex", source: "profile" },
  { label: "Last name", value: "Rivera", source: "profile" },
  { label: "Email", value: "alex.rivera@example.com", source: "profile" },
  { label: "Phone", value: "555-0142", source: "profile" },
  { label: "Resume", value: "alex-rivera-resume.pdf", kind: "file", source: "profile" },
  { label: "LinkedIn", value: "linkedin.com/in/example-alex-rivera", source: "profile" },
  { label: "School", value: "Lakeshore State University", source: "profile" },
  { label: "Graduation date", value: "May 2027", source: "learned answer" },
  { label: "Are you legally authorized to work in the United States?", value: "Yes", kind: "select", options: ["", "Yes", "No"], source: "profile" },
  { label: "Will you now or in the future require visa sponsorship?", value: "No", kind: "select", options: ["", "Yes", "No"], source: "profile" },
  { label: "Why are you interested in this role?", value: "I build backend services in Python at my campus IT job and want to work on systems real users depend on.", kind: "textarea", source: "resume (AI draft)" },
  { label: "Earliest start date", value: "", source: "", leave: true },
  { label: "Gender (voluntary)", value: "Decline to self-identify", kind: "select", options: ["", "Female", "Male", "Non-binary", "Decline to self-identify"], source: "profile" }
];

export function ExtensionDemo({ job, onClose }: { job: { company?: string; title?: string; platform: string }; onClose: () => void }) {
  const [values, setValues] = useState<string[]>(FIELDS.map(() => ""));
  const [step, setStep] = useState(-1);
  const [side, setSide] = useState<"left" | "right">("right");
  const [folded, setFolded] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);

  // Fill one field every 450 ms, like the extension does
  useEffect(() => {
    const start = setTimeout(() => setStep(0), 700);
    return () => clearTimeout(start);
  }, []);
  useEffect(() => {
    if (step < 0 || step >= FIELDS.length) return;
    const timer = setTimeout(() => {
      const field = FIELDS[step]!;
      if (!field.leave) setValues(v => v.map((x, i) => i === step ? field.value : x));
      formRef.current?.querySelector(`[data-field="${step}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      setStep(step + 1);
    }, 450);
    return () => clearTimeout(timer);
  }, [step]);

  const done = step >= FIELDS.length;
  const filled = FIELDS.filter((f, i) => !f.leave && values[i]).length;
  const missing = FIELDS.map((f, i) => ({ f, i })).filter(({ f, i }) => f.leave && !values[i]);
  const company = job.company ?? "Example Company";
  const site = job.platform === "workday" ? "Workday" : job.platform === "ashby" ? "Ashby" : "the company's site";

  return (
    <div className="xd-backdrop" onClick={onClose}>
      <div className="xd-window" onClick={e => e.stopPropagation()}>
        <div className="xd-bar">
          <span className="xd-dots"><i /><i /><i /></span>
          <span className="xd-url">careers.example.com/apply · sample form ({site})</span>
          <button className="ghost small-button" onClick={onClose}>Close</button>
        </div>
        <div className="xd-page" ref={formRef}>
          <h2>{job.title ?? "Software Engineer Intern"}</h2>
          <p className="xd-muted">{company} · Application</p>
          {FIELDS.map((f, i) => {
            const active = step === i;
            const red = done && f.leave && !values[i];
            const cls = `xd-field${active ? " xd-active" : ""}${values[i] && !f.leave ? " xd-filled" : ""}${red ? " xd-missing" : ""}`;
            return (
              <label key={f.label} className={cls} data-field={i}>
                <span>{f.label}{f.leave || i < 3 ? " *" : ""}</span>
                {f.kind === "select" ? (
                  <select value={values[i]} onChange={e => setValues(v => v.map((x, k) => k === i ? e.target.value : x))}>
                    {f.options!.map(o => <option key={o} value={o}>{o || "Select…"}</option>)}
                  </select>
                ) : f.kind === "textarea" ? (
                  <textarea rows={2} value={values[i]} onChange={e => setValues(v => v.map((x, k) => k === i ? e.target.value : x))} />
                ) : f.kind === "file" ? (
                  <div className="xd-file">{values[i] ? `📎 ${values[i]}` : "No file chosen"}</div>
                ) : (
                  <input value={values[i]} placeholder={f.leave ? "e.g. May 26, 2027" : ""} onChange={e => setValues(v => v.map((x, k) => k === i ? e.target.value : x))} />
                )}
                {values[i] && !f.leave && <em className="xd-source">from your {f.source}</em>}
              </label>
            );
          })}
          <button className="xd-submit" onClick={() => setSubmitted(true)}>Submit application</button>
        </div>

        <div className={`xd-panel ${side}${folded ? " folded" : ""}`}>
          <div className="xd-panel-bar">
            <button title="Move to the other corner" onClick={() => setSide(side === "left" ? "right" : "left")}>⇄</button>
            <button title="Fold / unfold" onClick={() => setFolded(!folded)}>{folded ? "+" : "–"}</button>
          </div>
          <b>🤖 CS Basher</b>
          {!folded && (
            <>
              <div>{done ? `Filled ${filled} fields.` : step < 0 ? "Reading the form…" : `Filling: ${FIELDS[Math.min(step, FIELDS.length - 1)]!.label}`}</div>
              {done && missing.length > 0 && <div className="xd-red">{missing.length} required field needs you (outlined in red): {missing.map(m => m.f.label).join(", ")}</div>}
              {done && missing.length === 0 && <div>Everything is filled. Check it, then press Submit.</div>}
              {done && <div className="xd-muted">I never press Submit here: you do.</div>}
            </>
          )}
        </div>

        {submitted && (
          <div className="xd-done">
            <h3>In the full version, this is your click</h3>
            <p>You check the answers and press <b>Submit</b> on the company's page. The extension sees the thank-you page and records it as sent. Answers you type to questions that are the same everywhere are learned, so next time they fill by themselves (dates and company-specific questions are always left to you).</p>
            <p className="xd-muted">This is a demo: nothing was sent.</p>
            <button className="primary" onClick={onClose}>Back to the app</button>
          </div>
        )}
      </div>
    </div>
  );
}
