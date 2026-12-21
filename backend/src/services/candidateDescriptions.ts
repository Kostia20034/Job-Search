import { pool } from "../database/connection.js";
import { updateJobDescription, markDescriptionFailed } from "../database/jobRepository.js";
import { ELIGIBLE_JOB_SQL, NEW_JOB_SQL } from "../filters/eligibility.js";
import { fetchJobDescription, hasJobApi } from "../fetchers/jobDescriptionFetcher.js";
import { openPageReader, type PageReader } from "../fetchers/browserFetcher.js";

// Descriptions for the jobs about to be shown or applied to (newest first), for match scores and cover letters. Public job-board
// APIs (Greenhouse, Lever, Ashby, Workday, SmartRecruiters), else the
// posting block in the company's page: no browser, no AI.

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

// One server for rate limits: Workday runs companies on several shared
// ones (acme.wd1., acme.wd501.myworkdayjobs.com), each with its own limit
export function serverOf(url: string): string {
  const host = new URL(url).hostname.toLowerCase();
  return /(?:^|\.)(wd\d+\.myworkday(?:jobs|site)\.com)$/.exec(host)?.[1] ?? host.split(".").slice(-2).join(".");
}

// Company pages without a posting block are opened in the hidden browser
// afterwards, at most this many per run (each takes a few seconds)
const BROWSER_LIMIT = 25;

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
  const forBrowser: { id: string; application_url: string }[] = [];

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
      // A company page: the browser reads it, now or in a later run
      if (!hasJobApi(job.application_url)) {
        if (forBrowser.length < BROWSER_LIMIT) forBrowser.push(job);
        continue;
      }
      await markDescriptionFailed(job.id);
      failed++;
    }
  }

  const read = await readInBrowser(forBrowser);
  saved += read.saved;
  failed += read.failed;

  console.log(`Job descriptions: ${saved} saved (${read.saved} read in the browser), ${failed} unavailable` +
    (blocked.size ? `; skipped (rate-limited): ${[...blocked].join(", ")}.` : "."));
  return { saved, failed };
}

// Pages read in the hidden browser, one at a time; a page that can't be
// read is tried again in 7 days
async function readInBrowser(jobs: { id: string; application_url: string }[]): Promise<{ saved: number; failed: number }> {
  if (!jobs.length) return { saved: 0, failed: 0 };
  let saved = 0;
  let failed = 0;
  let reader: PageReader;
  try {
    reader = await openPageReader();
  } catch (error) {
    // No browser installed (npm run setup installs it): try another time
    console.error("Job pages: the browser didn't start:", error instanceof Error ? error.message : error);
    return { saved, failed };
  }
  try {
    for (const job of jobs) {
      try {
        await updateJobDescription(job.id, await reader.read(job.application_url));
        saved++;
      } catch {
        await markDescriptionFailed(job.id);
        failed++;
      }
    }
  } finally {
    await reader.close().catch(() => {});
  }
  return { saved, failed };
}

