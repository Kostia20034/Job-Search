
import { pool } from "./connection.js";
import type { StoredJob } from "../models/StoredJob.js";




interface DescriptionJob {
    id: string;
    application_url: string;
    company_name: string;
    title: string;
}

export async function getJobsWithoutDescription(): Promise<DescriptionJob[]> {
    const result = await pool.query<DescriptionJob>(`
        SELECT id, application_url, company_name, title
        FROM jobs
        WHERE active = TRUE
          AND is_visible = TRUE
          AND priority > 0
          AND description IS NULL
          AND application_url LIKE 'https://%'
          AND (
              description_failed_at IS NULL
              OR description_failed_at < NOW() - INTERVAL '7 days'
          )
        ORDER BY priority DESC
        LIMIT 50
    `);

    return result.rows;
}

interface AnalysisJob {
    id: string;
    company_name: string;
    title: string;
    description: string;
}

export async function deleteInactiveJobs(): Promise<void> {
  const result = await pool.query(`
    DELETE FROM jobs
    WHERE active = false
  `);

  console.log(`Deleted ${result.rowCount} inactive jobs.`);
}

export async function getJobsWithoutAnalysis(): Promise<AnalysisJob[]> {
    const result = await pool.query<AnalysisJob>(`
        SELECT id, company_name, title, description
        FROM jobs
        WHERE active = TRUE
          AND is_visible = TRUE
          AND priority > 0
          AND description IS NOT NULL
          AND job_analysis IS NULL
          AND (
              analysis_failed_at IS NULL
              OR analysis_failed_at < NOW() - INTERVAL '7 days'
          )
        ORDER BY priority DESC
        LIMIT 400
    `);

    return result.rows;
}

export async function saveJobAnalysis(
    id: string,
    analysis: unknown
): Promise<void> {
    await pool.query(`
        UPDATE jobs
        SET job_analysis = $2::jsonb,
            analysis_failed_at = NULL
        WHERE id = $1
    `, [id, JSON.stringify(analysis)]);
}

export async function saveBrowserResult(
    id: string,
    description: string,
    rawPageText: string,
    analysis: unknown
): Promise<void> {
    await pool.query(`
        UPDATE jobs
        SET description = $2,
            raw_page_text = $3,
            job_analysis = $4::jsonb,
            description_source = 'playwright+gemini',
            description_fetched_at = NOW(),
            description_failed_at = NULL,
            analysis_failed_at = NULL
        WHERE id = $1
    `, [
        id,
        description,
        rawPageText,
        JSON.stringify(analysis)
    ]);
}

export async function markAnalysisFailed(id: string): Promise<void> {
    await pool.query(
        `UPDATE jobs SET analysis_failed_at = NOW() WHERE id = $1`,
        [id]
    );
}



export async function updateJobDescription(
    id: string,
    description: string
): Promise<void> {
    await pool.query(
        `UPDATE jobs
         SET description = $1,
             description_fetched_at = NOW()
         WHERE id = $2`,
        [description, id]
    );
}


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
                priority,
                posted_at,
                source_updated_at,
                raw_data
            )
            VALUES (
                $1, $2, $3, $4, $5, $6, $7,
                $8, $9, $10, $11, $12, $13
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
                priority = EXCLUDED.priority,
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
            job.priority,
            job.postedAt,
            job.sourceUpdatedAt,
            JSON.stringify(job.rawData)
        ];

        await pool.query(sql, values);
    }

    console.log(`Processed ${jobs.length} jobs`);
}


export async function deleteJob(
    sourceFeed: string,
    externalId: string
): Promise<void> {
    await pool.query(
        `DELETE FROM jobs
         WHERE source_feed = $1 AND external_id = $2`,
        [sourceFeed, externalId]
    );
}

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
    `SELECT COUNT(*)::int AS n FROM jobs WHERE first_seen_at >= $1`,
    [since]
  );

  return Number(result.rows[0].n);
}
