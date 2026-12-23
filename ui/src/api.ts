/*
 * How the website talks to the app
 *
 * In plain words: every screen uses these functions to get data from the app or to ask the Chrome
 * extension to open a job.
 */

// Talks to the bot's local server (same origin) and, through the
// extension's bridge (extension/ui-bridge.js), to the extension.

let token = localStorage.getItem("token") ?? "";
let extensionReady = false;

// Asks the extension something; null when it doesn't answer in time
const fromExtension = (type: string, extra: Record<string, unknown> = {}) =>
  new Promise<any>(resolve => {
    const id = Math.random().toString(36).slice(2);
    const listener = (event: MessageEvent) => {
      if (event.source === window && event.data?.source === "job-hunter-extension" && event.data.id === id) {
        window.removeEventListener("message", listener);
        resolve(event.data);
      }
    };
    window.addEventListener("message", listener);
    window.postMessage({ source: "job-hunter-ui", type, id, ...extra }, location.origin);
    setTimeout(() => {
      window.removeEventListener("message", listener);
      resolve(null);
    }, 800);
  });

// Token from the extension when it is installed, else the saved one
// (or, on the phone, from the link made in Settings: #key=..., read once and removed)
export async function connect(): Promise<boolean> {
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

// True when the Chrome extension is installed and answering
export const hasExtension = () => extensionReady;

// The secret app key
export const currentToken = () => token;

// Saves the app key in this browser
export function setToken(value: string) {
  token = value.trim();
  localStorage.setItem("token", token);
}

// Sends a request to the app and returns its answer
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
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
  if (extensionReady) {
    const answer = await askExtension(
      job.platform === "workday" ? "open-workday" : "open-site",
      { url: job.url },
      2500
    );
    if (answer?.ok) return "extension";
  }
  window.open(job.url, "_blank", "noopener");
  return "tab";
}

// The same question to the extension, with a waiting time of choice
const askExtension = (type: string, extra: Record<string, unknown>, ms: number) =>
  new Promise<any>(resolve => {
    const id = Math.random().toString(36).slice(2);
    const listener = (event: MessageEvent) => {
      if (event.source === window && event.data?.source === "job-hunter-extension" && event.data.id === id) {
        window.removeEventListener("message", listener);
        resolve(event.data);
      }
    };
    window.addEventListener("message", listener);
    window.postMessage({ source: "job-hunter-ui", type, id, ...extra }, location.origin);
    setTimeout(() => {
      window.removeEventListener("message", listener);
      resolve(null);
    }, ms);
  });

// One job, as shown on the Today screen
export type Job = {
  id: number;
  company: string;
  title: string;
  url: string;
  platform: string;
  location: string;
  isNew: boolean;
  savedAt?: string;
  postedAt?: string | null;
};
export type JobDetails = Job & {
  postedAt: string | null;
  locations: string[];
  pay: string | null;
  description: string;
};

// A Lever job the app prepared: the extension opens and fills it
export type Application = {
  id: number;
  company: string;
  title: string;
  url: string;
  platform: string;
  status: string;
  outcome: string | null;
  filled: number;
  required: number;
  updatedAt: string;
  submittedAt: string | null;
  problem: string | null;
  coverLetter: boolean;
  actions: ("fill" | "not-sent" | "sent")[];
};
