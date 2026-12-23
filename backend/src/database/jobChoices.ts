/*
 * Remembering what the user chose
 *
 * In plain words: saves whether the user pressed Apply, Later or "Not for me" on a job.
 */

import { pool } from "./connection.js";

// Apply / Later / Not for me on Today; the latest choice for a job wins.
// Used for the lists on Today.
export async function recordChoice(jobId: number, choice: "apply" | "later" | "skip"): Promise<boolean> {
  const result = await pool.query(
    `
    INSERT INTO job_choices (job_id, choice, company_name, title)
    SELECT id::text, $2, company_name, title FROM jobs WHERE id = $1
    ON CONFLICT (job_id) DO UPDATE SET choice = EXCLUDED.choice, created_at = NOW()
  `,
    [jobId, choice]
  );
  return result.rowCount === 1;
}
