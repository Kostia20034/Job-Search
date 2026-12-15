import { useEffect, useState } from "react";
import { DEMO_DOWNLOAD } from "./links";

// Demo website only: a step-by-step tour of the app. Each step opens a
// screen, outlines one part of it and explains it in plain words.

export type TourPlace = "today" | "applications" | "stats" | "settings";
type Step = { place: TourPlace; target?: string; title: string; text: string; extension?: boolean };

const STEPS: Step[] = [
  { place: "today", title: "Welcome to CS Basher 👋", text: "This is the real app with a made-up student, Alex Rivera, and real job postings. Click around freely: nothing is sent and nothing is saved. Let's take a 1-minute tour." },
  { place: "today", target: ".job", title: "Today: one job at a time", text: "Every morning the app finds new internship and new-grad jobs. Here you see the best one: company, title, and why it fits." },
  { place: "today", target: ".job-score", title: "Match score", text: "0 to 100, from the role, level, your favourite places, how new the posting is, and the skills on your resume. No AI guessing." },
  { place: "today", target: ".job .actions", title: "You decide", text: "Apply: the app fills the form. Later: keep it for tomorrow. Not for me: hide it (the app learns what you skip). Read more: the full posting." },
  { place: "today", target: ".job .actions .primary", title: "What Apply does on a company's site", text: "On Workday and company sites, the Chrome extension fills the form in your own browser. Press Next to watch it on a sample form.", extension: true },
  { place: "applications", target: "main .card", title: "Applications", text: "Everything the app filled or sent, in plain words: Sent, Needs you, Ready to send. Greenhouse ones can be sent from here; the rest you send on the site." },
  { place: "applications", target: "main .card .small-button", title: "What was sent", text: "Open any application to see every answer and where it came from: your profile, a learned answer, an AI draft, or you." },
  { place: "stats", target: "main .card", title: "Stats", text: "How many you sent, who answered, interviews, and which technologies companies ask for most right now." },
  { place: "settings", target: ".modes", title: "Autopilot or Manual", text: "Autopilot picks jobs and sends the Greenhouse ones it filled completely. Manual: you press Apply on each job yourself." },
  { place: "settings", target: ".send-summary", title: "Who presses Submit", text: "The app sends Greenhouse (and Workday only if you turn it on), up to a daily limit, with 10 minutes to cancel. Lever and company sites: always you." },
  { place: "settings", target: ".pause-button", title: "Pause everything", text: "One button stops all filling and sending until you press Resume. Handy when you got an offer or you're away." },
  { place: "today", title: "That's it 🎉", text: "The full version runs on your own computer (Windows or Mac), free. Your data never leaves it." }
];

export function Tour({ go, onExtension, open, setOpen }: {
  go: (place: TourPlace) => void;
  onExtension: () => void;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const [index, setIndex] = useState(0);
  const step = STEPS[index]!;

  // Open the step's screen, then outline its part once it is drawn
  useEffect(() => {
    if (!open) return;
    go(step.place);
    let marked: Element | null = null;
    const timer = setTimeout(() => {
      marked = step.target ? document.querySelector(step.target) : null;
      marked?.classList.add("tour-target");
      marked?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 450);
    return () => { clearTimeout(timer); marked?.classList.remove("tour-target"); };
  }, [open, index]);

  if (!open) return null;
  const last = index === STEPS.length - 1;
  const next = () => {
    if (step.extension) onExtension();
    if (last) { setOpen(false); setIndex(0); } else setIndex(index + 1);
  };

  return (
    <div className="tour-card" role="dialog" aria-label="Tour">
      <div className="tour-head">
        <span className="muted small">Step {index + 1} of {STEPS.length}</span>
        <button className="ghost small-button" onClick={() => { setOpen(false); setIndex(0); }}>Close</button>
      </div>
      <h3>{step.title}</h3>
      <p>{step.text}</p>
      <div className="row">
        {index > 0 && <button className="ghost" onClick={() => setIndex(index - 1)}>Back</button>}
        {last
          ? <a className="button primary" href={DEMO_DOWNLOAD} target="_blank" rel="noopener">Get the full version</a>
          : <button className="primary" onClick={next}>{step.extension ? "Show me" : "Next"}</button>}
      </div>
    </div>
  );
}
