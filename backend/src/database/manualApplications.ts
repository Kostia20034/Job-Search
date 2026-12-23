/*
 * Applications the user sent
 *
 * In plain words: records an application as sent when the user says so, also for jobs the app had
 * never seen before.
 */

import { pool } from "./connection.js";
import { isWorkdayUrl, workdayJobKey } from "../api/workday.js";

// Jobs the user applied to themselves (e.g. before using the app).
// Recording them marks the application submitted, so the app
// never lists the job again, and the trigger in sql/submissions.sql copies
// them into the permanent history with via = 'manual'.

// Same job for any copy of its link: host, /apply, query, trailing
// slash and case are ignored (job-boards. vs boards. Greenhouse too)
export function jobKey(url: string): string | null {
  try {
    const parsed = new URL(url.trim());
    if (!/^https?:$/.test(parsed.protocol)) return null;
    // Form steps are the same job: ".../job/123/apply/section/1" (Oracle)
    const path = parsed.pathname
      .toLowerCase()
      .replace(/(\/apply(\/[a-z-]+(\/\d+)?)?)*\/*$/, "")
      .replace(/\/+$/, "")
      // SmartRecruiters' second step
      .replace(/^(\/oneclick-ui\/.*)\/screening$/, "$1");

    // Embed links (/embed/job_app?token=...) identify the job only in
    // the query string, so their paths are the same for every job
    if (path.includes("/embed") || path.split("/").filter(Boolean).length < 2) return null;

    return path;
  } catch {
    return null;
  }
}

// SQL expression giving the same key for a stored URL
const KEY_SQL = `regexp_replace(regexp_replace(regexp_replace(lower(split_part(split_part(application_url, '?', 1), '#', 1)), '^https?://[^/]+', ''), '(/apply(/[a-z-]+(/[0-9]+)?)?)*/*$', ''), '^(/oneclick-ui/.*)/screening$', '\\1')`;

// "jobs.lever.co/ivo/..." -> "Ivo"; "job-boards.greenhouse.io/atoms/..." -> "Atoms"
function companyFromKey(key: string): string {
  const slug = key.split("/").filter(Boolean)[0] ?? "Unknown";
  return slug.replace(/[-_]+/g, " ").replace(/\b\w/g, c => c.toUpperCase());
}

// What to tell the user about one link
export type ManualResult = { url: string; result: string };
// Company and title read from the job page by the extension (job-info.js)
export type PageJob = { company?: string | null; title?: string | null };

// The open application for a job link, e.g. Lever's thanks page
// (".../<company>/<posting>/thanks") when the extension did not
// open that tab itself
export async function openApplicationFor(url: string): Promise<number | null> {
  // Workday URLs change through the steps; matched by requisition
  if (isWorkdayUrl(url)) {
    const key = workdayJobKey(url);
    if (!key) return null;
    const result = await pool.query(
      `SELECT id, application_url FROM applications
       WHERE lower(application_url) LIKE $1
         AND status IN ('ready_for_review', 'approved', 'manual_review')`,
      [`https://${key.split("|")[0]}/%`]
    );
    const rows = result.rows.filter(row => workdayJobKey(row.application_url) === key);
    return rows.length === 1 ? Number(rows[0].id) : null;
  }

  let key: string | null = null;

  try {
    const parsed = new URL(url);
    parsed.pathname = parsed.pathname.replace(/\/thanks\/?$/i, "");
    key = jobKey(parsed.toString());
  } catch {
    return null;
  }

  if (!key) return null;

  const result = await pool.query(
    `SELECT id FROM applications
     WHERE ${KEY_SQL} = $1
       AND status IN ('ready_for_review', 'approved', 'manual_review')`,
    [key]
  );

  return result.rows.length === 1 ? Number(result.rows[0].id) : null;
}

// Records a job as applied to. It may be an application the app knows, a job from its list, or a
// job that is completely new.
export async function recordApplied(url: string, info: PageJob = {}): Promise<ManualResult> {
  const key = jobKey(url);
  if (!key) return { url, result: "❔ not a valid link" };

  const manual = JSON.stringify({
    approval: { state: "approved", via: "manual" },
    submission: { via: "manual", confirmedAt: new Date().toISOString() }
  });

  // 1. The app already knows this application
  const existing = await pool.query(
    `SELECT id, status, company_name FROM applications WHERE ${KEY_SQL} = $1`,
    [key]
  );

  if (existing.rows[0]) {
    const app = existing.rows[0];

    if (app.status === "submitted") return { url, result: `✔️ ${app.company_name}: already recorded` };
    if (["processing", "queued"].includes(app.status)) {
      return { url, result: `⏳ ${app.company_name}: being prepared right now, try again in a few minutes` };
    }

    await pool.query(
      `
      UPDATE applications
      SET status = 'submitted', submitted_at = NOW(), last_error = NULL, updated_at = NOW(),
          form_data = form_data || $2::jsonb
      WHERE id = $1 AND status NOT IN ('submitted', 'processing', 'queued')
    `,
      [app.id, manual]
    );

    return { url, result: `✅ ${app.company_name}: marked as applied` };
  }

  // 2. A job from the job sources, never prepared
  const job = await pool.query(
    `SELECT id, company_name, title, application_url FROM jobs WHERE ${KEY_SQL} = $1 LIMIT 1`,
    [key]
  );

  if (job.rows[0]) {
    const j = job.rows[0];
    await pool.query(
      `
      INSERT INTO applications (job_id, company_name, title, application_url, status, submitted_at, form_data)
      VALUES ($1, $2, $3, $4, 'submitted', NOW(), $5::jsonb)
      ON CONFLICT DO NOTHING
    `,
      [String(j.id), j.company_name, j.title, j.application_url, manual]
    );

    return { url, result: `✅ ${j.company_name} — ${j.title}: recorded, will be skipped` };
  }

  // 3. Unknown job (applied elsewhere, Handshake): the company and title
  // the extension read from the page, else guessed from the link
  const company = info.company?.trim() || companyFromKey(key);
  const title = info.title?.trim() || "(added manually)";
  await pool.query(
    `
    INSERT INTO applications (job_id, company_name, title, application_url, status, submitted_at, form_data)
    VALUES ($1, $2, $3, $4, 'submitted', NOW(), $5::jsonb)
    ON CONFLICT DO NOTHING
  `,
    [`manual:${key}`, company, title, url.trim().split(/[?#]/)[0], manual]
  );

  return {
    url,
    result: `✅ ${company}${info.title ? ` — ${title}` : ""}: recorded (job not in the database)`
  };
}

// Undo a mistaken /applied. Only entries added by hand are removed;
// applications submitted by the app or the extension stay.
export async function deleteManual(url: string): Promise<ManualResult> {
  const key = jobKey(url);
  if (!key) return { url, result: "❔ not a valid link" };

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const removed = await client.query(
      `DELETE FROM submissions WHERE ${KEY_SQL} = $1 AND via = 'manual' RETURNING company_name`,
      [key]
    );

    // The application row goes too, so the job returns to the pool
    await client.query(
      `DELETE FROM applications
       WHERE ${KEY_SQL} = $1 AND status = 'submitted'
         AND form_data->'submission'->>'via' = 'manual'`,
      [key]
    );

    await client.query("COMMIT");

    return removed.rows[0]
      ? { url, result: `🗑 ${removed.rows[0].company_name}: removed` }
      : { url, result: "❔ no manually added entry for this link" };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// LinkedIn shows a job at /jobs/view/<id> or beside a list
// (/jobs/search?currentJobId=<id>): saved under /jobs/view/<id>, so jobs
// picked from one list don't share an address
export function linkedInJobUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (!/(^|\.)linkedin\.com$/.test(parsed.hostname)) return url;
    const id =
      parsed.pathname.match(/^\/jobs\/view\/(?:[^/]*-)?(\d+)/)?.[1] ||
      parsed.searchParams.get("currentJobId");
    return id && /^\d+$/.test(id) ? `https://www.linkedin.com/jobs/view/${id}` : url;
  } catch {
    return url;
  }
}

// The extension's "I submitted this" for the job in the current tab: its open application (Workday
// by requisition, others by link), else recorded as a new one. "remembered" is the job the
// extension last opened or filled in that tab: after Submit the tab often shows a thanks page at
// another address, which must not become a new job.
export async function markTabSubmitted(
  url: string,
  remembered: { applicationId?: number | null; jobUrl?: string | null } = {},
  info: PageJob = {}
): Promise<ManualResult> {
  if (remembered.applicationId) {
    const row = (
      await pool.query(`SELECT status, company_name FROM applications WHERE id = $1`, [
        remembered.applicationId
      ])
    ).rows[0];
    if (row?.status === "submitted") return { url, result: `✔ ${row.company_name}: already marked as sent` };
  }
  const id =
    remembered.applicationId ||
    (remembered.jobUrl ? await openApplicationFor(remembered.jobUrl) : null) ||
    (await openApplicationFor(url));

  if (id !== null) {
    const result = await pool.query(
      `
      UPDATE applications
      SET status = 'submitted', submitted_at = NOW(), last_error = NULL, updated_at = NOW(),
          form_data = COALESCE(form_data, '{}'::jsonb) || jsonb_build_object(
            'approval', jsonb_build_object('state', 'approved', 'approvedAt', NOW(), 'via', 'user'),
            'submission', jsonb_build_object('confirmedAt', NOW(), 'via', 'user')
          )
      WHERE id = $1 AND status IN ('ready_for_review', 'approved', 'manual_review')
      RETURNING company_name
    `,
      [id]
    );
    const company = result.rows[0]?.company_name;
    if (company) return { url, result: `✅ ${company}: marked as sent` };
  }

  // The job's own link, not the thanks page it moved to
  const link = linkedInJobUrl(remembered.jobUrl ?? url);
  if (isWorkdayUrl(link)) return { url, result: "❔ No open Workday application for this job." };
  return recordApplied(link, info);
}
