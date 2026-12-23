/*
 * Cleaning up after a crash
 *
 * In plain words: when the app stopped in the middle of something, this puts the unfinished
 * applications back in a clear state at the next start.
 */

import { pool } from "./connection.js";

// At bot startup nothing can still be running (one bot process), so
// any 'processing' row was interrupted (crash, PC restart, low memory;
// left from the time the app prepared and sent applications). One whose
// Submit was clicked becomes failed; the others wait for the user.
export async function recoverInterrupted(): Promise<{ status: string; n: number }[]> {
  const result = await pool.query(`
    UPDATE applications
    SET status = CASE
          WHEN COALESCE(form_data->'submission' ? 'clickedAt', FALSE) THEN 'failed'
          WHEN form_data->'approval'->>'state' = 'approved' THEN 'approved'
          ELSE 'queued'
        END,
        last_error = CASE
          WHEN COALESCE(form_data->'submission' ? 'clickedAt', FALSE)
            THEN 'Interrupted after clicking submit (bot stopped). Check your email before retrying.'
          ELSE 'Interrupted (bot stopped); resumed automatically.'
        END,
        updated_at = NOW()
    WHERE status = 'processing'
    RETURNING status
  `);

  const counts = new Map<string, number>();
  for (const row of result.rows) counts.set(row.status, (counts.get(row.status) ?? 0) + 1);

  return [...counts].map(([status, n]) => ({ status, n }));
}
