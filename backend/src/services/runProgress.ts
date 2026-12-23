/*
 * What the app is doing right now
 *
 * In plain words: keeps track of the current step of a job check, so the Today screen can show it.
 */

// What the job check is doing right now, for the Today screen. In
// memory only (a restart starts it again).

export type RoutineStep = "jobs" | "descriptions";

let routine: { step: RoutineStep; since: number } | null = null;

// Notes the current step; null when finished
export function routineStep(step: RoutineStep | null): void {
  routine = step ? { step, since: Date.now() } : null;
}

export type Progress = {
  running: boolean;
  step: RoutineStep | null;
  since: string | null;
};

// The current step and when it started
export function progress(): Progress {
  return {
    running: routine !== null,
    step: routine?.step ?? null,
    since: routine ? new Date(routine.since).toISOString() : null
  };
}
