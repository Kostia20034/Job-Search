/*
 * The list of jobs on the Today screen
 *
 * In plain words: picks the jobs worth showing today. They match the user's search, are not
 * applied to yet and are sorted newest first.
 */

import { pool } from "../database/connection.js";
import { ELIGIBLE_JOB_SQL, NEW_JOB_SQL } from "../filters/eligibility.js";
import { loadJobFilters } from "../filters/jobFilters.js";
import { fetchJobDescription } from "../fetchers/jobDescriptionFetcher.js";
import { updateJobDescription } from "../database/jobRepository.js";

// Jobs shown on Today, on every platform: the user picks which to apply
// to and the Chrome extension fills them. Newest first, as the filter bar
// (src/filters/jobFilters.ts) lets through, at most 60.

export type TodayJob = {
  id: number;
  company: string;
  title: string;
  url: string;
  platform: "workday" | "ashby" | "greenhouse" | "lever" | "site";
  location: string;
  isNew: boolean;
  postedAt: string | null;
};

// Which application website a job link belongs to
const platformOf = (url: string): TodayJob["platform"] =>
  /myworkdayjobs\.com/i.test(url)
    ? "workday"
    : /ashbyhq\.com/i.test(url)
      ? "ashby"
      : /greenhouse\.io/i.test(url)
        ? "greenhouse"
        : /lever\.co/i.test(url)
          ? "lever"
          : "site";

// The jobs for today, newest first
export async function todayJobs(limit = 60): Promise<TodayJob[]> {
  // Date posted, from the filter bar (0 = any time)
  const { days } = await loadJobFilters();
  // Try the newest candidates before running the costly eligibility
  // checks on the whole board; all of them if that window wasn't enough
  const query = (window: number | null) =>
    pool
      .query(
        `
    SELECT ${JOB_COLUMNS}
    FROM (
      SELECT j.* FROM jobs j
      WHERE j.active
        AND j.application_url ILIKE 'https://%'
        AND ($2::int = 0 OR j.posted_at >= current_date - $2::int)
        AND NOT EXISTS (SELECT 1 FROM job_choices c WHERE c.job_id = j.id::text)
      ORDER BY j.posted_at DESC NULLS LAST, j.id DESC
      LIMIT $1
    ) j
    WHERE ${ELIGIBLE_JOB_SQL}
    ORDER BY j.posted_at DESC NULLS LAST, j.id DESC
    LIMIT $3
  `,
        [window, days, limit]
      )
      .then(r => r.rows);
  const first = await query(300);
  const rows = first.length === limit ? first : await query(null);
  return dropTwins(rows).map(toTodayJob);
}

// The cards on Today: jobs saved for later before today come back on top,
// but only those the filter bar lets through, like every other job. (The
// "Saved for later" list always has them all.)
export async function todayCards(): Promise<TodayJob[]> {
  const { days } = await loadJobFilters();
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const [back, jobs] = await Promise.all([
    pool.query(
      `
      SELECT ${JOB_COLUMNS}, j.saved_at
      FROM (
        -- The LIMIT keeps this step first: only saved jobs are checked,
        -- not the whole board once per saved job
        SELECT j.*, c.created_at AS saved_at
        FROM job_choices c JOIN jobs j ON j.id::text = c.job_id
        WHERE c.choice = 'later' AND c.created_at < $2
        ORDER BY c.created_at DESC LIMIT 100
      ) j
      WHERE ($1::int = 0 OR j.posted_at >= current_date - $1::int)
        AND ${ELIGIBLE_JOB_SQL}
      ORDER BY j.saved_at DESC`,
      [days, startOfDay]
    ),
    todayJobs()
  ]);
  return [...back.rows.map(r => ({ ...toTodayJob(r), savedAt: r.saved_at })), ...jobs];
}

// The same job listed twice (other link or Workday site) counts once;
// the same title in other cities is a different job
function dropTwins<T extends { company_name: string; title: string; locations: string[] | null }>(
  rows: T[]
): T[] {
  const seen = new Set<string>();
  return rows.filter(r => {
    const key = `${r.company_name}|${r.title}|${[...(r.locations ?? [])].sort().join(",")}`.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// One job from the database in the form the website needs
function toTodayJob(r: any): TodayJob {
  return {
    id: Number(r.id),
    company: r.company_name,
    title: r.title,
    url: r.application_url,
    platform: platformOf(r.application_url),
    // The place that was searched, else the first one
    location: r.place_found ?? (Array.isArray(r.locations) ? String(r.locations[0] ?? "") : ""),
    isNew: r.is_new === true,
    postedAt: r.posted_at ? new Date(r.posted_at).toISOString() : null
  };
}

// What is read from the database for each job
const JOB_COLUMNS = `j.id, j.company_name, j.title, j.application_url, j.locations, j.posted_at, ${NEW_JOB_SQL} AS is_new, j.description, job_place_found(j.locations) AS place_found`;

// "Later" jobs (still open, newest choice first) and hidden jobs
// ("Not for me", and skips from before job_choices), for the lists
// on Today; each with the day it was put there
export async function savedJobs(
  kind: "later" | "hidden" | "applied"
): Promise<(TodayJob & { savedAt: string })[]> {
  const result =
    kind === "later"
      ? await pool.query(`
        SELECT ${JOB_COLUMNS}, c.created_at AS saved_at
        FROM job_choices c JOIN jobs j ON j.id::text = c.job_id
        WHERE c.choice = 'later' AND j.active
        ORDER BY c.created_at DESC LIMIT 100`)
      : // Apply pressed in the last 3 weeks and not confirmed sent yet (thanks
        // page, confirmation email or the user's "I sent it"); a job the app
        // closed or the user skipped drops out
        kind === "applied"
        ? await pool.query(`
        SELECT ${JOB_COLUMNS}, c.created_at AS saved_at
        FROM job_choices c JOIN jobs j ON j.id::text = c.job_id
        WHERE c.choice = 'apply' AND c.created_at > NOW() - INTERVAL '21 days'
          AND NOT EXISTS (
            SELECT 1 FROM applications a
            WHERE (a.job_id = j.id::text OR lower(a.application_url) = lower(j.application_url))
              AND a.status IN ('submitted', 'job_closed'))
        ORDER BY c.created_at DESC LIMIT 50`)
        : await pool.query(`
        SELECT ${JOB_COLUMNS}, COALESCE(c.created_at, a.created_at) AS saved_at
        FROM jobs j
        LEFT JOIN job_choices c ON c.job_id = j.id::text AND c.choice = 'skip'
        LEFT JOIN applications a ON a.job_id = j.id::text AND COALESCE((a.form_data->>'skipped')::boolean, false)
        WHERE c.job_id IS NOT NULL OR a.id IS NOT NULL
        ORDER BY saved_at DESC LIMIT 200`);
  return result.rows.map(r => ({ ...toTodayJob(r), savedAt: r.saved_at }));
}

// "Not for me" undone: the job can be shown and picked again
export async function restoreJob(jobId: number): Promise<{ ok: boolean }> {
  await pool.query(`DELETE FROM job_choices WHERE job_id = $1::text`, [jobId]);
  await pool.query(
    `
    DELETE FROM applications
    WHERE job_id = $1::text AND status = 'job_closed' AND COALESCE((form_data->>'skipped')::boolean, false)
  `,
    [jobId]
  );
  return { ok: true };
}

// Pay as the posting states it ("$45/hour", "$120,000 - $150,000")
export function payIn(text: string): string | null {
  const match =
    /\$\s?\d[\d,.]*\s?[kK]?(?:\s?(?:-|–|to)\s?\$?\s?\d[\d,.]*\s?[kK]?)?(?:\s?(?:\/|per|an|a)\s?(?:hour|hr|year|yr|annum|month))?/.exec(
      text
    );
  return match ? match[0].replace(/\s+/g, " ").trim() : null;
}

// "Read more" on a job card. The description is untrusted page text:
// sent as plain text only. Fetched from the public job-board API when
// the app does not have it yet.
export async function jobDetails(jobId: number) {
  const row = (
    await pool.query(
      `
    SELECT ${JOB_COLUMNS}, j.description_failed_at FROM jobs j WHERE j.id = $1`,
      [jobId]
    )
  ).rows[0];
  if (!row) return null;

  let description: string | null = row.description;
  if (!description && /^https:\/\//i.test(row.application_url)) {
    try {
      description = await Promise.race([
        fetchJobDescription(row.application_url),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 15000))
      ]);
      await updateJobDescription(String(row.id), description);
    } catch {
      description = null;
    }
  }

  const text = (description ?? "")
    .replace(/<(?:br|\/p|\/li|\/h\d)[^>]*>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*/g, "\n\n")
    .trim();

  return {
    ...toTodayJob(row),
    postedAt: row.posted_at,
    locations: Array.isArray(row.locations) ? row.locations : [],
    pay: payIn(text),
    description: text.slice(0, 20000)
  };
}
