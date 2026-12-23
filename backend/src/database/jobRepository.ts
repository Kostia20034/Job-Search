/*
 * Saving and updating jobs
 *
 * In plain words: everything that writes to the list of jobs in the database: new jobs, closed
 * jobs and job descriptions.
 */

import { pool } from "./connection.js";
import { PLACE_SQL } from "../filters/eligibility.js";
import type { StoredJob } from "../models/StoredJob.js";

// Removes jobs that are closed
export async function deleteInactiveJobs(): Promise<void> {
  const result = await pool.query(`
    DELETE FROM jobs
    WHERE active = false
  `);

  console.log(`Deleted ${result.rowCount} inactive jobs.`);
}

// Saves the description of a job
export async function updateJobDescription(id: string, description: string): Promise<void> {
  await pool.query(
    `UPDATE jobs
         SET description = $1,
             description_fetched_at = NOW()
         WHERE id = $2`,
    [description, id]
  );
}

// Adds new jobs and updates the ones already known
export async function saveJobs(jobs: StoredJob[]): Promise<void> {
  for (const job of jobs) {
    const sql = `
            INSERT INTO jobs (
                source_feed,
                external_id,
                company_name,
                title,
                category,
                locations,
                application_url,
                active,
                is_visible,
                posted_at,
                source_updated_at,
                raw_data
            )
            VALUES (
                $1, $2, $3, $4, $5, $6, $7,
                $8, $9, $10, $11, $12
            )

            ON CONFLICT (source_feed, external_id)
            DO UPDATE SET
                company_name = EXCLUDED.company_name,
                title = EXCLUDED.title,
                category = EXCLUDED.category,
                locations = EXCLUDED.locations,
                application_url = EXCLUDED.application_url,
                active = EXCLUDED.active,
                is_visible = EXCLUDED.is_visible,
                posted_at = EXCLUDED.posted_at,
                source_updated_at = EXCLUDED.source_updated_at,
                raw_data = EXCLUDED.raw_data,
                last_seen_at = NOW();
        `;

    const values = [
      job.sourceFeed,
      job.externalId,
      job.companyName,
      job.title,
      job.category,
      job.locations,
      job.applicationUrl,
      job.active,
      job.isVisible,
      job.postedAt,
      job.sourceUpdatedAt,
      JSON.stringify(job.rawData)
    ];

    await pool.query(sql, values);
  }

  console.log(`Processed ${jobs.length} jobs`);
}

// Removes one job
export async function deleteJob(sourceFeed: string, externalId: string): Promise<void> {
  await pool.query(
    `DELETE FROM jobs
         WHERE source_feed = $1 AND external_id = $2`,
    [sourceFeed, externalId]
  );
}

// Notes that a description could not be read, so it isn't tried again right away
export async function markDescriptionFailed(id: string): Promise<void> {
  await pool.query(
    `UPDATE jobs
         SET description_failed_at = NOW()
         WHERE id = $1`,
    [id]
  );
}

// Jobs added by a sync that started at `since` (daily run summary)
export async function countJobsSeenSince(since: Date): Promise<number> {
  const result = await pool.query(
    `SELECT COUNT(*)::int AS n FROM jobs j WHERE first_seen_at >= $1 AND ${PLACE_SQL}`,
    [since]
  );

  return Number(result.rows[0].n);
}
