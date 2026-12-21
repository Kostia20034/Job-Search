// What the job check is doing right now, for the Today screen. In
// memory only (a restart starts it again).

export type RoutineStep = "jobs" | "descriptions";

let routine: { step: RoutineStep; since: number } | null = null;

export function routineStep(step: RoutineStep | null): void {
  routine = step ? { step, since: Date.now() } : null;
}

export type Progress = {
  running: boolean;
  step: RoutineStep | null;
  since: string | null;
};

export function progress(): Progress {
  return {
    running: routine !== null,
    step: routine?.step ?? null,
    since: routine ? new Date(routine.since).toISOString() : null
  };
}
