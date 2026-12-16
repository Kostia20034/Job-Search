import { pool } from "../database/connection.js";

export type { ExtensionQuestion } from "./extensionAnswers.js";
import { loadProfile } from "../auto_apply/profile.js";
import { answerForApplication, type ExtensionQuestion } from "./extensionAnswers.js";
import { encrypt, decrypt, generatePassword } from "../services/credentials.js";
import { gmailConnected, waitForEmailCode, workdayVerificationLink } from "../services/gmailCodes.js";
import { isDemoAccount, DEMO_REFUSED } from "../config/account.js";

// Workday is filled by the Chrome extension in the user's own
// browser (Workday sites check for automated browsers). The
// extension reads the questions of each step; this module answers
// them with the shared resolver and keeps the application in
// PostgreSQL. The user clicks Next and Submit.

export function isWorkdayUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.hostname.endsWith(".myworkdayjobs.com");
  } catch {
    return false;
  }
}

// Same job for every Workday URL of it (job page, /apply steps,
// locales): host + requisition ID, the part after the last "_" of
// the job's path segment, e.g. ".../SW-Engineer-Intern_JR100300"
export function workdayJobKey(url: string): string | null {
  if (!isWorkdayUrl(url)) return null;

  const parsed = new URL(url);
  const segments = parsed.pathname.split("/").filter(Boolean);
  const start = segments.findIndex(s => s === "job" || s === "details");

  for (const segment of start >= 0 ? segments.slice(start + 1) : segments) {
    const req = /_([A-Za-z0-9-]*\d[A-Za-z0-9-]*)$/.exec(decodeURIComponent(segment))?.[1];
    if (req) return `${parsed.hostname.toLowerCase()}|${req.toLowerCase()}`;
  }

  return null;
}

// Rows of `table` for the same Workday job
async function findByKey(table: "jobs" | "applications", url: string) {
  const key = workdayJobKey(url);
  if (!key) return [];

  const host = key.split("|")[0]!;
  const columns = table === "jobs"
    ? "id, company_name, title, application_url, description"
    : "id, company_name, title, application_url, status, form_data";

  const result = await pool.query(
    `SELECT ${columns} FROM ${table} WHERE lower(application_url) LIKE $1`,
    [`https://${host}/%`]
  );

  return result.rows.filter(row => workdayJobKey(row.application_url) === key);
}

// The open (or submitted) application for a Workday job URL; one is
// created when the user starts a job the app did not list
async function applicationFor(url: string, pageTitle: string) {
  const [existing] = await findByKey("applications", url);
  if (existing) return existing;

  const [job] = await findByKey("jobs", url);
  const tenant = new URL(url).hostname.split(".")[0] ?? "Workday";
  const jobUrl = job?.application_url ?? url.split("?")[0]!.replace(/\/apply(\/.*)?$/, "");

  await pool.query(`
    INSERT INTO applications (job_id, company_name, title, application_url, status, form_data)
    VALUES ($1, $2, $3, $4, 'manual_review', '{"platform": "workday"}'::jsonb)
    ON CONFLICT DO NOTHING
  `, [
    job ? String(job.id) : `workday:${workdayJobKey(url)}`,
    job?.company_name ?? tenant,
    job?.title ?? (pageTitle.slice(0, 200) || "(Workday job)"),
    jobUrl
  ]);

  const [created] = await findByKey("applications", url);
  return created;
}

// Answers for the questions of one Workday step
export async function workdayAnswers(url: string, pageTitle: string, input: ExtensionQuestion[]) {
  const app = await applicationFor(url, pageTitle);

  if (!app) throw new Error("No application for this Workday job");

  const [job] = await findByKey("jobs", url);

  return answerForApplication(app, input, "workday", job?.description);
}

// Highest-priority Workday jobs not applied to yet. Each gets an
// application (manual_review) so it shows in the extension list.
export async function nextWorkdayJobs(limit: number) {
  const result = await pool.query(`
    INSERT INTO applications (job_id, company_name, title, application_url, status, form_data)
    SELECT j.id::text, j.company_name, j.title, j.application_url, 'manual_review',
           '{"platform": "workday"}'::jsonb
    FROM jobs j
    WHERE j.active = TRUE
      AND j.application_url ILIKE 'https://%.myworkdayjobs.com/%'
      AND NOT EXISTS (
        SELECT 1 FROM applications a
        WHERE a.job_id = j.id::text OR a.application_url = j.application_url
      )
    ORDER BY j.priority DESC NULLS LAST
    LIMIT $1
    ON CONFLICT DO NOTHING
    RETURNING id, company_name, title, application_url
  `, [Math.min(Math.max(limit, 1), 20)]);

  return result.rows.map(row => ({
    id: Number(row.id),
    company: row.company_name,
    title: row.title,
    url: row.application_url
  }));
}

// The account for one Workday site. Created (email + generated
// password) the first time; the password is stored encrypted.
export type WorkdayAccount = {
  email: string;
  password: string;
  isNew: boolean;
  acceptAgreements: boolean;
};

export async function workdayAccount(host: string): Promise<WorkdayAccount> {
  if (!host.endsWith(".myworkdayjobs.com")) throw new Error("Not a Workday host");
  // No accounts on real company sites for a made-up person
  if (isDemoAccount()) throw new Error(DEMO_REFUSED);

  const profile = await loadProfile();
  const existing = await pool.query(
    "SELECT email, password_encrypted FROM workday_accounts WHERE host = $1",
    [host]
  );

  const acceptAgreements = profile.applicationInfo.acceptAgreements === true;

  if (existing.rows[0]) {
    return {
      email: existing.rows[0].email as string,
      password: decrypt(existing.rows[0].password_encrypted),
      isNew: false,
      acceptAgreements
    };
  }

  const password = generatePassword();

  await pool.query(
    `INSERT INTO workday_accounts (host, email, password_encrypted)
     VALUES ($1, $2, $3) ON CONFLICT (host) DO NOTHING`,
    [host, profile.personal.email, encrypt(password)]
  );

  // Another request may have created it first
  return { ...await workdayAccount(host), isNew: true };
}

// The application for a Workday URL, if the app has one (fill score)
export async function workdayApplicationId(url: string): Promise<number | null> {
  const [app] = await findByKey("applications", url);
  return app ? Number(app.id) : null;
}

// Approval for the extension to click Submit on this job: the user
// pressed Apply on it in manual mode ("choice"), or the standing
// approval profile autoSubmit.workday under the daily cap ("auto")
export async function workdayAutoSubmit(url: string, preview = false): Promise<{ allowed: boolean; reason: string | null; via?: "auto" | "choice" }> {
  const settings = (await loadProfile()).applicationInfo.autoSubmit;
  if (settings?.testMode) return { allowed: false, reason: "Test mode: I fill, you decide whether to send" };

  const [app] = await findByKey("applications", url);
  if (!app) return { allowed: false, reason: "The app does not know this job" };
  if (app.status === "submitted") return { allowed: false, reason: "Already submitted" };

  const jobIds = (await findByKey("jobs", url)).map(job => String(job.id));
  let chosen = false;
  if (jobIds.length) {
    const picked = await pool.query(
      `SELECT 1 FROM job_choices WHERE choice = 'apply' AND job_id = ANY($1::text[])`, [jobIds]);
    chosen = !!picked.rowCount;
  }

  if (!chosen && !settings?.workday) return { allowed: false, reason: "Auto-submit for Workday is off in the profile" };
  return reserveWorkdaySend(Number(app.id), chosen ? "choice" : "auto", settings?.dailyCap ?? 0, preview);
}

// The countdown only previews permission. Serialize the final count and
// reservation across tabs, including separate bot processes.
export async function reserveWorkdaySend(id: number, via: "auto" | "choice", cap: number, preview = false) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('workday-send'))");
    if (via === "auto") {
      const today = await client.query(`
        SELECT COUNT(*)::int AS n FROM applications
        WHERE application_url ILIKE 'https://%.myworkdayjobs.com/%'
          AND ((submitted_at >= CURRENT_DATE AND form_data->'approval'->>'via' = 'auto')
            OR (form_data->'workdaySend'->>'day' = CURRENT_DATE::text
              AND form_data->'workdaySend'->>'via' = 'auto'))
      `);
      const used = Number(today.rows[0].n);
      if (used >= cap) {
        await client.query("ROLLBACK");
        return { allowed: false, reason: `Daily auto-submit limit reached (${used}/${cap})` };
      }
    }

    const open = `WHERE id = $1 AND status IN ('manual_review', 'ready_for_review', 'approved')
      AND form_data->'workdaySend'->>'day' IS DISTINCT FROM CURRENT_DATE::text`;
    const result = preview
      ? await client.query(`SELECT 1 FROM applications ${open}`, [id])
      : await client.query(`
          UPDATE applications SET form_data = form_data || jsonb_build_object(
            'workdaySend', jsonb_build_object('day', CURRENT_DATE::text, 'via', $2::text))
          ${open}`, [id, via]);
    await client.query("COMMIT");
    return result.rowCount
      ? { allowed: true, reason: null, via }
      : { allowed: false, reason: "Job closed or submission already attempted today" };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// "linkedin.com/in/x" -> "https://www.linkedin.com/in/x"
function fullUrl(link: string): string {
  if (!link) return "";
  if (/^https?:\/\//i.test(link)) return link;
  return `https://${/^www\./i.test(link) || !/linkedin\.com/i.test(link) ? "" : "www."}${link}`;
}

// Contact and address details for the "My Information" step
export async function workdayProfile() {
  const profile = await loadProfile();
  const p = profile.personal;

  return {
    firstName: p.firstName,
    lastName: p.lastName,
    email: p.email,
    phone: p.phone,
    address: profile.address,
    // Workday accepts only full URLs
    linkedin: fullUrl(profile.links.linkedin),
    github: fullUrl(profile.links.github),
    education: profile.education,
    // Latest job (company, title, dates, current)
    employment: profile.employment,
    // Voluntary self-identification, filled from the profile as on
    // Greenhouse and Lever; disability at the user's request
    eeo: profile.voluntaryIdentification,
    heardAbout: profile.applicationInfo.heardAbout ?? ""
  };
}

// With Gmail connected: the account verification link Workday emailed after
// the user clicked Create Account (null if none came)
export async function workdayVerificationLinkFor(host: string, since: number) {
  if (!host.endsWith(".myworkdayjobs.com")) throw new Error("Not a Workday host");

  if (!gmailConnected()) {
    return { link: null, reason: "Gmail isn't connected: open the link in Workday's email yourself" };
  }

  // Never older than 30 minutes
  const from = Math.max(Number(since) || 0, Date.now() - 30 * 60 * 1000) - 60 * 1000;
  const link = await waitForEmailCode(workdayVerificationLink(host), from);

  return { link, reason: link ? null : "No verification email within 2 minutes" };
}
