/*
 * The daily alarm clock
 *
 * In plain words: runs one task a day at a set time (the 8:00 phone note), also when the computer
 * was asleep or switched off at that moment.
 */

import fs from "node:fs";
import path from "node:path";

// Runs a task every day at a local time ("HH:MM").
// Checks the wall clock every 30 seconds instead of using one long
// timer: a sleeping PC may not advance long timers, but the wall
// clock is right after waking, so a run missed during sleep happens
// within 30 seconds of waking up. The schedule (on/off, time) is read
// again on every check, so a change in the web UI applies at once.
//
// The date of the last run is kept in stateFile, so a bot started
// after the run time (PC turned on late, restart after a crash) runs
// today's task once, and never twice on the same day.
export function scheduleDaily(
  schedule: () => Promise<{ enabled: boolean; time: string }>,
  stateFile: string,
  task: () => Promise<void>
): void {
  let running = false;

  const check = async () => {
    if (running) return;

    const { enabled, time } = await schedule().catch(() => ({ enabled: false, time: "" }));
    const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
    if (!enabled || !match) return;

    const now = new Date();
    const runAt = new Date(now);
    runAt.setHours(Number(match[1]), Number(match[2]), 0, 0);

    if (now < runAt || lastRunDate(stateFile) === localDate(now)) return;

    running = true;

    // Recorded before the task: a crash during the run must not
    // start it again after the restart
    saveRunDate(stateFile, localDate(now));

    try {
      await task();
    } catch (error) {
      console.error("Daily run failed:", error);
    } finally {
      running = false;
    }
  };

  setInterval(check, 30000);
  void check();
}

// A run started by hand counts as today's: the scheduled one is skipped
export function recordRun(stateFile: string): void {
  saveRunDate(stateFile, localDate(new Date()));
}

// YYYY-MM-DD in local time
function localDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// The day the task last ran, or null when it never did
function lastRunDate(stateFile: string): string | null {
  try {
    return fs.readFileSync(stateFile, "utf8").trim();
  } catch {
    return null;
  }
}

// Remembers that the task ran on this day
function saveRunDate(stateFile: string, date: string): void {
  try {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, date);
  } catch (error) {
    console.error("Could not save the daily run date:", error);
  }
}
