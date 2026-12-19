// Talks to the bot's local server (same origin) and, through the
// extension's bridge (extension/ui-bridge.js), to the extension.

let token = localStorage.getItem("token") ?? "";
let extensionReady = false;

// The demo website (npm run build:demo): every call is answered in the
// browser from sample data (src/demo/), and Apply shows the extension's
// filling on a sample form. The real app never has this flag.
export const IS_DEMO = import.meta.env.VITE_DEMO === "1";

const fromExtension = (type: string, extra: Record<string, unknown> = {}) => new Promise<any>(resolve => {
  const id = Math.random().toString(36).slice(2);
  const listener = (event: MessageEvent) => {
    if (event.source === window && event.data?.source === "job-hunter-extension" && event.data.id === id) {
      window.removeEventListener("message", listener);
      resolve(event.data);
    }
  };
  window.addEventListener("message", listener);
  window.postMessage({ source: "job-hunter-ui", type, id, ...extra }, location.origin);
  setTimeout(() => { window.removeEventListener("message", listener); resolve(null); }, 800);
});

// Token from the extension when it is installed, else the saved one
// (or, on the phone, from the link made in Settings: #key=..., read once and removed)
export async function connect(): Promise<boolean> {
  if (IS_DEMO) { extensionReady = true; return true; }
  const fromLink = new URLSearchParams(location.hash.slice(1)).get("key");
  if (fromLink) {
    setToken(fromLink);
    history.replaceState(null, "", location.pathname);
  }
  const hello = await fromExtension("hello");
  extensionReady = Boolean(hello);
  if (hello?.token && !fromLink) setToken(hello.token);
  // The extension has no key (or an old one): give it ours
  else if (hello && token && hello.token !== token) await fromExtension("set-token", { token });
  return Boolean(token);
}

export const hasExtension = () => extensionReady;

export const currentToken = () => token;

export function setToken(value: string) {
  token = value.trim();
  localStorage.setItem("token", token);
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (IS_DEMO) return (await import("./demo/mockApi")).mockApi<T>(path, options);
  const response = await fetch(`/api/ui${path}`, {
    ...options,
    headers: { "x-job-hunter-token": token, "content-type": "application/json" }
  });
  if (response.status === 401) throw new Error("unauthorized");
  if (!response.ok) throw new Error(`The app answered ${response.status}`);
  return response.json();
}

// Workday jobs open through the extension (it then fills every step);
// other sites open in a new tab, then "Fill this page"
// Opens a job: through the extension (so it fills the page), else, or
// when the extension doesn't confirm within 2.5 s, in a plain tab.
// "extension" or "tab" says which.
export async function openJob(job: { url: string; platform: string }): Promise<"extension" | "tab"> {
  if (IS_DEMO) {
    window.dispatchEvent(new CustomEvent("demo-open-job", { detail: job }));
    return "extension";
  }
  if (extensionReady) {
    const answer = await askExtension(job.platform === "workday" ? "open-workday" : "open-site", { url: job.url }, 2500);
    if (answer?.ok) return "extension";
  }
  window.open(job.url, "_blank", "noopener");
  return "tab";
}

const askExtension = (type: string, extra: Record<string, unknown>, ms: number) => new Promise<any>(resolve => {
  const id = Math.random().toString(36).slice(2);
  const listener = (event: MessageEvent) => {
    if (event.source === window && event.data?.source === "job-hunter-extension" && event.data.id === id) {
      window.removeEventListener("message", listener);
      resolve(event.data);
    }
  };
  window.addEventListener("message", listener);
  window.postMessage({ source: "job-hunter-ui", type, id, ...extra }, location.origin);
  setTimeout(() => { window.removeEventListener("message", listener); resolve(null); }, ms);
});

export type Job = { id: number; company: string; title: string; url: string; platform: string; location: string; isNew: boolean;
  score: number; reasons: string[]; newSkills: string[]; savedAt?: string };
export type JobDetails = Job & { postedAt: string | null; locations: string[]; pay: string | null; description: string;
  haveSkills: string[]; missingSkills: string[] };

// A Lever job the app prepared: the extension opens and fills it
export function fillLever(applicationId: number) {
  window.postMessage({ source: "job-hunter-ui", type: "fill-lever", applicationId }, location.origin);
}
export type Application = {
  id: number; company: string; title: string; url: string; platform: string; status: string;
  outcome: string | null; filled: number; required: number; updatedAt: string; submittedAt: string | null;
  problem: string | null; coverLetter: boolean; actions: ("review" | "submit" | "retry" | "not-sent" | "sent")[];
};
export type Mode = "autopilot" | "manual";
export type Settings = {
  dailyRun: { enabled: boolean; time: string; applications: number; preferredLocations: string[];
    pick: "app" | "you"; minScore: number; maxAgeDays: number };
  autoSubmit: { greenhouse: boolean; workday: boolean; dailyCap: number; testMode: boolean };
  // Read only; a change is sent as setMode
  mode: Mode | "custom";
};

// How much the app does by itself, in plain words
export const MODES: [Mode, string, string, string][] = [
  ["autopilot", "🚀", "Autopilot", "I pick jobs, fill them, and send the Greenhouse ones I could fill completely. Workday and other sites wait for you (unless you turn on Workday below)."],
  ["manual", "🎮", "Manual", "I suggest jobs. You read about each one and press Apply; I fill it and send it (Lever and company sites: you press Submit)."]
];
