/*
 * Collecting job descriptions
 *
 * In plain words: downloads the descriptions of the newest jobs ahead of time, politely and with
 * pauses, so they are ready when the user opens a job.
 */

import { pool } from "../database/connection.js";
import { updateJobDescription, markDescriptionFailed } from "../database/jobRepository.js";
import { ELIGIBLE_JOB_SQL, NEW_JOB_SQL } from "../filters/eligibility.js";
import { fetchJobDescription } from "../fetchers/jobDescriptionFetcher.js";

// Descriptions for the jobs about to be shown or applied to (newest
// first), for cover letters and "Read more". Public job-board
// APIs (Greenhouse, Lever, Ashby, Workday, SmartRecruiters), else the
// posting block in the company's page: no browser, no AI.

const TIMEOUT = 15000;

// Gives up on work that takes too long
async function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), TIMEOUT);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

// One server for rate limits: Workday runs companies on several shared
// ones (acme.wd1., acme.wd501.myworkdayjobs.com), each with its own limit
export function serverOf(url: string): string {
  const host = new URL(url).hostname.toLowerCase();
  return (
    /(?:^|\.)(wd\d+\.myworkday(?:jobs|site)\.com)$/.exec(host)?.[1] ?? host.split(".").slice(-2).join(".")
  );
}

// Downloads the missing descriptions, newest jobs first
export async function fetchCandidateDescriptions(limit = 80): Promise<{ saved: number; failed: number }> {
  const { rows } = await pool.query(`
    SELECT j.id, j.application_url
    FROM jobs j
    WHERE ${ELIGIBLE_JOB_SQL}
      AND j.description IS NULL
      AND j.application_url ILIKE 'https://%'
      AND (j.description_failed_at IS NULL OR j.description_failed_at < NOW() - INTERVAL '7 days')
    ORDER BY ${NEW_JOB_SQL} DESC, j.posted_at DESC NULLS LAST
    LIMIT 1000
  `);

  let saved = 0;
  let failed = 0;
  // A server that refuses (403/429) is left alone for this run; the
  // others go on. Such jobs don't use up the limit.
  const blocked = new Set<string>();

  // Workday limits fast readers: at most one request every 2 seconds
  // per Workday server
  const lastAsked = new Map<string, number>();

  for (const job of rows) {
    if (saved + failed >= limit) break;
    const server = serverOf(job.application_url);
    if (blocked.has(server)) continue;
    if (server.includes("myworkday")) {
      const wait = (lastAsked.get(server) ?? 0) + 2000 - Date.now();
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
      lastAsked.set(server, Date.now());
    }
    try {
      const description = await withTimeout(fetchJobDescription(job.application_url));
      await updateJobDescription(job.id, description);
      saved++;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/\b(?:403|429)\b/.test(message)) {
        blocked.add(server);
        continue;
      }
      await markDescriptionFailed(job.id);
      failed++;
    }
  }

  console.log(
    `Job descriptions: ${saved} saved, ${failed} unavailable` +
      (blocked.size ? `; skipped (rate-limited): ${[...blocked].join(", ")}.` : ".")
  );
  return { saved, failed };
}
