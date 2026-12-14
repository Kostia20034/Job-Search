import { pool } from "../database/connection.js";
import { updateJobDescription, markDescriptionFailed } from "../database/jobRepository.js";
import { ELIGIBLE_JOB_SQL, NEW_JOB_SQL } from "../filters/eligibility.js";
import { fetchJobDescription } from "../fetchers/jobDescriptionFetcher.js";

// Descriptions for the jobs about to be shown or applied to (best and
// newest first), for match scores and cover letters. Public job-board
// APIs only (Greenhouse, Lever, Ashby, Workday): no browser, no AI.

const TIMEOUT = 15000;

async function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), TIMEOUT); });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchCandidateDescriptions(limit = 80): Promise<{ saved: number; failed: number }> {
  const { rows } = await pool.query(`
    SELECT j.id, j.application_url
    FROM jobs j
    WHERE ${ELIGIBLE_JOB_SQL}
      AND j.description IS NULL
      AND j.application_url ILIKE 'https://%'
      AND (j.description_failed_at IS NULL OR j.description_failed_at < NOW() - INTERVAL '7 days')
      AND j.application_url ~* '(greenhouse\\.io|lever\\.co|ashbyhq\\.com|myworkdayjobs\\.com|myworkdaysite\\.com)/'
    ORDER BY ${NEW_JOB_SQL} DESC, j.priority DESC NULLS LAST, j.posted_at DESC NULLS LAST
    LIMIT $1
  `, [limit]);

  let saved = 0;
  let failed = 0;
  // A platform that blocks or rate-limits us is skipped for this run
  // (Workday often answers 429); the others go on
  const blocked = new Set<string>();
  const platform = (url: string) => /greenhouse/i.test(url) ? "greenhouse" : /lever\.co/i.test(url) ? "lever"
    : /ashbyhq/i.test(url) ? "ashby" : "workday";

  for (const job of rows) {
    if (blocked.has(platform(job.application_url))) continue;
    try {
      const description = await withTimeout(fetchJobDescription(job.application_url));
      await updateJobDescription(job.id, description);
      saved++;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/\b(?:403|429)\b/.test(message)) {
        blocked.add(platform(job.application_url));
        continue;
      }
      await markDescriptionFailed(job.id);
      failed++;
    }
  }

  console.log(`Job descriptions: ${saved} saved, ${failed} unavailable` +
    (blocked.size ? `; skipped (rate-limited): ${[...blocked].join(", ")}.` : "."));
  return { saved, failed };
}
