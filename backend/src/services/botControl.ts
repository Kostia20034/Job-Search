import { exec } from "node:child_process";
import { promisify } from "node:util";

import { workerRunning } from "../auto_apply/applicationWorker.js";
import { browserWindowsOpen } from "./applicationActions.js";

// The web UI's Restart button

const run = promisify(exec);

type Result = { ok: boolean; message: string };

function busyReason(): string | null {
  if (workerRunning()) return "Applications are being prepared right now. Try again when they finish.";
  if (browserWindowsOpen()) return "A review or sending window is open. Try again when it's done.";
  return null;
}

// True when start-bot.cmd (its restart loop) started this process
async function startedByLoop(): Promise<boolean> {
  // Mac and Linux: start-bot.sh says so
  if (process.platform !== "win32") return process.env.JH_LOOP === "1";
  try {
    const { stdout } = await run(
      `powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter 'ProcessId=${process.ppid}').CommandLine"`,
      { timeout: 15000 }
    );
    return /start-bot\.cmd/i.test(stdout);
  } catch {
    return false;
  }
}

// start-bot.cmd starts the bot again 10 seconds after it stops
export async function restartBot(): Promise<Result> {
  if (!await startedByLoop()) {
    return { ok: false, message: "The bot was not started by the app icon (start-bot), so it can't come back by itself. Restart it by hand." };
  }
  const busy = busyReason();
  if (busy) return { ok: false, message: busy };

  console.log("Restart requested from the web UI.");
  setTimeout(() => process.exit(0), 500);
  return { ok: true, message: "Restarting… back in about 15 seconds." };
}
