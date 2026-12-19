import { ELIGIBLE_JOB_SQL, NEW_JOB_SQL } from "../filters/eligibility.js";
import { pool } from "./connection.js";
import { rankContext, rankJob, dropTwins, pickJobs } from "../filters/ranking.js";

// Platforms the app prepares itself (src/auto_apply/platforms.ts)
export const APP_PLATFORM_SQL = `(
  j.application_url ILIKE 'https://%greenhouse.io/%'
  OR j.application_url ILIKE 'https://jobs.lever.co/%'
  OR j.application_url ILIKE 'https://jobs.eu.lever.co/%'
)`;

// Jobs the daily run may pick. maxAgeDays: only jobs posted in that many
// days (0 = any age), so a short day is not filled up with old postings.
export async function dailyCandidates(maxAgeDays = 0): Promise<any[]> {
  const result = await pool.query(`
    SELECT j.id, j.company_name, j.title, j.application_url, j.locations, ${NEW_JOB_SQL} AS is_new,
           j.job_analysis->'required_skills' AS required_skills, j.description
    FROM jobs j
    WHERE ${ELIGIBLE_JOB_SQL} AND ${APP_PLATFORM_SQL}
      AND ($1::int = 0 OR j.posted_at >= current_date - $1::int)
      -- Skipped, saved for later (only the user's Apply sends those) or chosen
      AND NOT EXISTS (SELECT 1 FROM job_choices c WHERE c.job_id = j.id::text)
    ORDER BY is_new DESC, j.priority DESC NULLS LAST, j.posted_at DESC NULLS LAST
    LIMIT 400
  `, [maxAgeDays]);
  return result.rows;
}

// Every new job (posted today or yesterday) first, even beyond the
// limit (at most 30); then up to the limit by score (favourite places
// raise the match score). The score is the match score moved by what the app
// learned from the user's choices; jobs below minScore are not
// picked (src/filters/ranking.ts). Only eligible jobs
// (src/filters/eligibility.ts).
export async function enqueueJobs(
  limit = 5,
  preferred: { minScore?: number | undefined; maxAgeDays?: number | undefined } = {}
): Promise<{ rows: any[]; newJobs: number }> {

  const candidates = await dailyCandidates(preferred.maxAgeDays ?? 0);

  const context = await rankContext();
  const scored = dropTwins(candidates).map(r => ({ ...r, score: rankJob(r, context).score }));
  const picked = pickJobs(scored, limit, { minScore: preferred.minScore ?? 0 });

  // Inserted in pick order: preparation takes the oldest first
  const result = await pool.query(`
    INSERT INTO applications (job_id, company_name, title, application_url)
    SELECT j.id::text, j.company_name, j.title, j.application_url
    FROM unnest($1::bigint[]) WITH ORDINALITY AS p(id, n)
    JOIN jobs j ON j.id = p.id
    ORDER BY p.n
    ON CONFLICT DO NOTHING
    RETURNING *
  `, [picked.map(j => Number(j.id))]);

  return { rows: result.rows, newJobs: picked.filter(j => j.is_new).length };
}

// A job the user chose on Today: prepared next, and (while automatic
// sending is on) sent when fully filled (the Apply press is the approval, "chosen")
export async function queueChosenJob(jobId: number): Promise<number | null> {
  const result = await pool.query(`
    INSERT INTO applications (job_id, company_name, title, application_url, form_data)
    SELECT j.id::text, j.company_name, j.title, j.application_url, '{"chosen": true}'::jsonb
    FROM jobs j WHERE j.id = $1 AND ${APP_PLATFORM_SQL}
    ON CONFLICT DO NOTHING
    RETURNING id
  `, [jobId]);
  return result.rows[0] ? Number(result.rows[0].id) : null;
}

export async function claimNextApplication() {
  const result = await pool.query(`
    UPDATE applications
    SET status = 'processing',
        attempts = attempts + 1,
        updated_at = NOW()
    WHERE id = (
      SELECT id
      FROM applications
      WHERE status = 'queued'
      ORDER BY created_at, id
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING *
  `);

  return result.rows[0] ?? null;
}

export async function updateApplicationStatus(
  url: string,
  status: string,
  error: string | null = null
) {
  await pool.query(`
    UPDATE applications
    SET status = $2,
        last_error = $3,
        updated_at = NOW()
    WHERE application_url = $1
  `, [url, status, error]);
}

// At bot startup nothing can still be running (one bot process), so
// any 'processing' row was interrupted (crash, PC restart, low memory).
// Preparation goes back to the queue; a claimed submission that never
// clicked Submit goes back to approved; one that clicked becomes
// failed and is never resubmitted automatically.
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
