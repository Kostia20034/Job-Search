// What the bot is doing right now, for the Today screen: the morning
// routine's step, or the minute before a scheduled run. In memory only
// (a restart starts it again).

export type RoutineStep = "jobs" | "descriptions" | "replies";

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

export function routineStep(step: RoutineStep | null): void {
  routine = step ? { step, since: Date.now() } : null;
}

export type Progress = {
  running: boolean;
  step: RoutineStep | "countdown" | null;
  since: string | null;
  // The scheduled morning routine starts then unless cancelled
  startsAt: string | null;
};

export function progress(): Progress {
  const step = countdown ? "countdown" : routine?.step ?? null;
  return {
    running: step !== null,
    step,
    since: routine ? new Date(routine.since).toISOString() : null,
    startsAt: countdown ? new Date(countdown.startsAt).toISOString() : null
  };
}
