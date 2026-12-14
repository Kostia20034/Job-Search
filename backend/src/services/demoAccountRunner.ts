import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isDemoAccount } from "../config/account.js";

// Switching accounts (sidebar "Account"): the Demo account is a second
// copy of the app (src/demoAccount.ts) on its own port; this starts it
// when needed and gives the address to open. Both copies use the same
// app key.

const SCRIPT = fileURLToPath(new URL("../demoAccount.ts", import.meta.url));
const DEMO_PORT = 4318;
const MAIN_PORT = Number(process.env.JH_MAIN_PORT || 4317);

let child: ChildProcess | null = null;

const link = (port: number) => `http://127.0.0.1:${port}/#key=${encodeURIComponent(process.env.EXTENSION_TOKEN ?? "")}`;

async function demoAnswers(): Promise<boolean> {
  return fetch(`http://127.0.0.1:${DEMO_PORT}/api/ui/account`, {
    headers: { "x-job-hunter-token": process.env.EXTENSION_TOKEN ?? "" },
    signal: AbortSignal.timeout(2000)
  }).then(r => r.ok, () => false);
}

async function startDemo(): Promise<void> {
  if (await demoAnswers()) return;
  if (!child) {
    child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), SCRIPT], {
      cwd: process.cwd(),
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, JH_PARENT_PID: String(process.pid), JH_MAIN_PORT: String(process.env.EXTENSION_API_PORT || 4317) }
    });
    child.stdout?.on("data", data => process.stdout.write(`[demo account] ${data}`));
    child.stderr?.on("data", data => process.stderr.write(`[demo account] ${data}`));
    child.once("close", () => { child = null; });
  }
  // First start: database, jobs and the sample resume (up to a minute)
  const until = Date.now() + 90_000;
  while (Date.now() < until) {
    if (await demoAnswers()) return;
    if (!child) break;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw new Error("The Demo account didn't start (see the bot log).");
}

export function currentAccount(): "me" | "demo" {
  return isDemoAccount() ? "demo" : "me";
}

// The address of the other account's window
export async function switchAccount(to: "me" | "demo"): Promise<{ ok: boolean; url?: string; message?: string }> {
  try {
    if (to === "me") return { ok: true, url: link(isDemoAccount() ? MAIN_PORT : Number(process.env.EXTENSION_API_PORT || 4317)) };
    if (isDemoAccount()) return { ok: true, url: link(DEMO_PORT) };
    await startDemo();
    return { ok: true, url: link(DEMO_PORT) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}
