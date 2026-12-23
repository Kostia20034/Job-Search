/*
 * Replies the user enters by hand
 *
 * In plain words: saves a company's answer (for example an interview invitation) when the user
 * marks it on the Applications screen.
 */

import { pool } from "./connection.js";

// "Got a reply" on a sent application (Applications), for users who
// don't connect Gmail or got the answer another way (a call, LinkedIn).
// Saved like a Gmail reply (email_replies, id "manual:<submission>") so
// Today and Applications show it; "applied" clears it.

// The replies the user can choose from
export const MANUAL_OUTCOMES = [
  "applied",
  "next_step",
  "assessment",
  "interview",
  "rejected",
  "offer"
] as const;
export type ManualOutcome = (typeof MANUAL_OUTCOMES)[number];

// Saves the reply for one sent application
export async function setManualReply(
  applicationId: number,
  outcome: ManualOutcome
): Promise<{ ok: boolean; message?: string }> {
  const submission = (
    await pool.query(
      `
    SELECT s.id FROM applications a JOIN submissions s ON s.application_url = a.application_url
    WHERE a.id = $1`,
      [applicationId]
    )
  ).rows[0] as { id: number } | undefined;
  if (!submission) return { ok: false, message: "Only sent applications can have a reply." };

  await pool.query(`UPDATE submissions SET outcome = $2, outcome_updated_at = NOW() WHERE id = $1`, [
    submission.id,
    outcome
  ]);
  if (outcome === "applied") {
    await pool.query(`DELETE FROM email_replies WHERE message_id = $1`, [`manual:${submission.id}`]);
  } else {
    await pool.query(
      `
      INSERT INTO email_replies (message_id, submission_id, outcome, received_at)
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (message_id) DO UPDATE SET outcome = EXCLUDED.outcome, received_at = NOW()
    `,
      [`manual:${submission.id}`, submission.id, outcome]
    );
  }
  return { ok: true };
}
