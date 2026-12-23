/*
 * Looking for new jobs every two hours
 *
 * In plain words: downloads the job lists and the descriptions of new jobs, by itself or when the
 * user presses the button.
 */

import { pool } from "../database/connection.js";
import { syncJobs } from "./jobSyncService.js";
import { countJobsSeenSince } from "../database/jobRepository.js";
import { fetchCandidateDescriptions } from "./candidateDescriptions.js";
import { routineStep } from "./runProgress.js";

// New jobs: the public job lists are fetched every 2 hours while the app
// runs (and from the "Check for new jobs" button), then the descriptions
// of the newest jobs are read for their skills. Nothing is applied to:
// the user picks jobs on Today. The last check is kept in the settings
// row 'job_check' ({ at, jobsFound, problem }), shown on Today.

export const JOB_CHECK_EVERY_MS = 2 * 60 * 60 * 1000;

// When the last check ran and what it found
export type JobCheck = { at: string; jobsFound: number | null; problem: string | null };

// True when the last check is too long ago
export const jobCheckDue = (last: string | null, now = Date.now()) =>
  !last || now - new Date(last).getTime() >= JOB_CHECK_EVERY_MS;

// The last check, for the Today screen
export async function lastJobCheck(): Promise<JobCheck | null> {
  const row = (
    await pool.query(`SELECT value FROM settings WHERE name = 'job_check'`).catch(() => ({ rows: [] }))
  ).rows[0];
  return row?.value ?? null;
}

let running = false;
// True while a check is running
export const jobCheckRunning = () => running;

// One check at a time, whoever started it; false when one was running
export async function checkJobs(): Promise<boolean> {
  if (running) return false;
  running = true;
  const started = new Date();
  let jobsFound: number | null = null;
  let problem: string | null = null;
  try {
    routineStep("jobs");
    try {
      await syncJobs();
      jobsFound = await countJobsSeenSince(started);
    } catch (error) {
      // Jobs already in the database still show
      problem = error instanceof Error ? error.message : String(error);
      console.error("Job sync failed:", problem);
    }

    // Skills of the newest jobs; never stops the check
    routineStep("descriptions");
    await fetchCandidateDescriptions().catch(error => console.error("Job descriptions failed:", error));

    await pool
      .query(
        `
      INSERT INTO settings (name, value) VALUES ('job_check', $1::jsonb)
      ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
    `,
        [JSON.stringify({ at: started.toISOString(), jobsFound, problem })]
      )
      .catch(error => console.error("Could not save the job check:", error.message));
    console.log(`Job check: ${jobsFound ?? "?"} new postings.`);
  } finally {
    routineStep(null);
    running = false;
  }
  return true;
}

// Looks at the clock once a minute, so a check missed while the PC slept
// (or the app was closed) happens right after it is back
export function scheduleJobChecks(): void {
  const tick = async () => {
    if (running || !jobCheckDue((await lastJobCheck())?.at ?? null)) return;
    await checkJobs().catch(error => console.error("Job check failed:", error));
  };
  setInterval(tick, 60_000);
  void tick();
}
