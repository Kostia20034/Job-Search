import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../liveDemo.ts", import.meta.url));

// Starts the live demo (src/liveDemo.ts) in its own process, one at a
// time, and keeps its latest progress for the UI. Nothing is sent or
// saved by it (see liveDemo.ts).

type DemoState = { running: boolean; stage: string; error?: string; jobs: unknown[]; startedAt: string | null };

let child: ChildProcess | null = null;
let state: DemoState = { running: false, stage: "", jobs: [], startedAt: null };

export function liveDemoState(): DemoState {
  return state;
}

export function startLiveDemo(): { ok: boolean; message: string } {
  if (child) return { ok: false, message: "The live demo is already running: look for its browser window." };

  state = { running: true, stage: "starting", jobs: [], startedAt: new Date().toISOString() };
  child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), SCRIPT], {
    cwd: process.cwd(),
    stdio: ["ignore", "pipe", "pipe"],
    env: process.env
  });

  const lines = createInterface({ input: child.stdout! });
  lines.on("line", line => {
    if (!line.startsWith("LIVE_DEMO ")) return;
    try {
      const update = JSON.parse(line.slice(10));
      state = { ...state, stage: String(update.stage ?? ""), jobs: Array.isArray(update.jobs) ? update.jobs : state.jobs, ...(update.error ? { error: String(update.error) } : {}) };
    } catch { /* not ours */ }
  });
  child.stderr?.on("data", data => process.stderr.write(`[live demo] ${data}`));
  child.once("close", () => {
    lines.close();
    child = null;
    state = { ...state, running: false };
  });
  child.once("error", error => {
    child = null;
    state = { ...state, running: false, error: error.message };
  });

  return { ok: true, message: "A browser window opens and fills three real job forms with a sample person. Nothing is sent." };
}
