// What the bot is doing right now, for the Today screen: the morning
// routine's step and, while applications are prepared, how many are
// done, which company is being filled and about when all will be
// ready. In memory only (a restart starts it again).

export type RoutineStep = "jobs" | "descriptions" | "picking" | "replies";

// Until one application finishes in this process, one is guessed to
// take this long (most take 1-3 minutes, mostly waiting for AI)
const DEFAULT_PREPARE_MS = 2 * 60_000;
// The last few preparation times; the estimate is their average
const recent: number[] = [];

let routine: { step: RoutineStep; since: number } | null = null;
// The scheduled morning routine waits a minute first; the user can
// start it at once or cancel today's run
let countdown: { startsAt: number; decide: (go: boolean) => void } | null = null;

// True when the run should go ahead (time is up or "Start now")
export function countdownBeforeRun(ms: number): Promise<boolean> {
  return new Promise(resolve => {
    const timer = setTimeout(() => decide(true), ms);
    const decide = (go: boolean) => { clearTimeout(timer); countdown = null; resolve(go); };
    countdown = { startsAt: Date.now() + ms, decide };
  });
}

// "Start now" (true) or "Cancel" (false); false when nothing waits
export function decideCountdown(go: boolean): boolean {
  if (!countdown) return false;
  countdown.decide(go);
  return true;
}

let batch: { since: number; done: number; active: Map<number, { company: string; since: number }> } | null = null;

export function routineStep(step: RoutineStep | null): void {
  routine = step ? { step, since: Date.now() } : null;
}

export function batchStarted(): void {
  batch = { since: Date.now(), done: 0, active: new Map() };
}

export function batchFinished(): void {
  batch = null;
}

export function applicationStarted(id: number, company: string): void {
  batch?.active.set(id, { company, since: Date.now() });
}

export function applicationFinished(id: number): void {
  const started = batch?.active.get(id);
  if (!batch || !started) return;
  batch.active.delete(id);
  batch.done++;
  recent.push(Date.now() - started.since);
  if (recent.length > 10) recent.shift();
}

export function averagePrepareMs(): number {
  return recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : DEFAULT_PREPARE_MS;
}

// Milliseconds until the last application is ready: the ones running
// finish after about one average each (at least 10 more seconds), then
// each waiting one takes the first free slot for one average.
export function remainingMs(runningFor: number[], waiting: number, parallel: number, average: number): number {
  const slots = runningFor.map(ms => Math.max(average - ms, 10_000));
  while (slots.length < Math.max(1, parallel)) slots.push(0);
  slots.sort((a, b) => a - b);
  for (let i = 0; i < waiting; i++) {
    slots[0]! += average;
    slots.sort((a, b) => a - b);
  }
  return Math.max(...slots);
}

export type Progress = {
  running: boolean;
  step: RoutineStep | "preparing" | "countdown" | null;
  since: string | null;
  // The scheduled morning routine starts then unless cancelled
  startsAt: string | null;
  preparing: null | { done: number; left: number; current: string[]; readyAt: string | null };
};

// waiting: applications still queued (from the database)
export function progress(waiting: number, parallel: number, paused: boolean): Progress {
  const now = Date.now();
  const preparing = batch ? (() => {
    const running = [...batch.active.values()];
    const left = running.length + waiting;
    const ms = remainingMs(running.map(r => now - r.since), waiting, parallel, averagePrepareMs());
    return {
      done: batch.done,
      left,
      current: running.map(r => r.company),
      // Paused: nothing new starts, so no time can be promised
      readyAt: left && !paused ? new Date(now + ms).toISOString() : null
    };
  })() : null;
  const step = countdown ? "countdown" : routine?.step ?? (batch ? "preparing" : null);
  const since = routine?.since ?? batch?.since ?? null;
  return { running: step !== null, step, since: since ? new Date(since).toISOString() : null,
    startsAt: countdown ? new Date(countdown.startsAt).toISOString() : null, preparing };
}
