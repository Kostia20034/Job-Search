/*
 * Applications on company websites
 *
 * In plain words: supports the "Fill this page" button. It works out which job an open web page
 * belongs to, keeps a record of that application and finds the answers for its form.
 */

import { pool } from "../database/connection.js";
import { jobKey } from "../database/manualApplications.js";
import { platformFor } from "../auto_apply/platforms.js";
import { isWorkdayUrl } from "./workday.js";
import { greenhouseJob } from "./greenhouseExtension.js";
import { answerForApplication, type ExtensionQuestion } from "./extensionAnswers.js";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { loadProfile } from "../auto_apply/profile.js";
import { writeCoverLetter, saveCoverLetterPdf } from "../coverLetter/coverLetter.js";

// Any company career site, filled by the extension's "Fill this page"
// (extension/page-fill.js). These applications always stay in
// manual_review: the user checks the page and submits it, then marks
// it submitted (popup button or /applied).

// Same job: host plus the path key used for /applied links
function pageKey(url: string): { host: string; key: string } | null {
  try {
    const parsed = new URL(url);
    const key = jobKey(url);
    if (parsed.protocol !== "https:" || !key) return null;
    return { host: parsed.hostname.toLowerCase().replace(/^www\./, ""), key };
  } catch {
    return null;
  }
}

// What the extension remembers about the tab: the job the app opened
// there (from Apply on Today) and an id of its own for the tab
export type PageRef = { jobUrl?: string | null; tabKey?: string | null };

// The address that names the job. Some application pages have no job in
// their address (SuccessFactors "portalcareer?_s.crb=<session>", Handshake
// "?jobId="): then the job the app opened in that tab, else an address
// made from the tab's own id ("https://<host>/~tab/<id>"), so Fill again,
// saved answers and "I submitted this" all find the same application.
export function pageUrl(url: string, ref: PageRef = {}): string {
  if (pageKey(url)) return url;
  if (ref.jobUrl && isOtherSite(ref.jobUrl)) return ref.jobUrl;
  if (ref.tabKey && /^[a-z0-9]{8,40}$/i.test(ref.tabKey)) {
    try {
      const host = new URL(url).hostname;
      if (host) return `https://${host}/~tab/${ref.tabKey}`;
    } catch {
      return url;
    }
  }
  return url;
}

// Greenhouse, Lever and Workday have their own flows
export function isOtherSite(url: string): boolean {
  return Boolean(pageKey(url)) && !platformFor(url) && !isWorkdayUrl(url);
}

// Pages "Fill this page" may fill: company sites, and Greenhouse and
// Lever jobs the user opened by themselves (from Handshake, a link)
export function isFillable(url: string): boolean {
  return (
    isOtherSite(url) ||
    greenhouseJob(url) !== null ||
    (platformFor(url)?.name === "lever" && pageKey(url) !== null)
  );
}

// Finds the job or application saved for a web address, also when the address is written a little
// differently
async function findByKey(table: "jobs" | "applications", url: string) {
  const page = pageKey(url);
  if (!page) return [];

  const greenhouse = greenhouseJob(url);
  const columns =
    table === "jobs"
      ? "id, company_name, title, application_url, description"
      : "id, company_name, title, application_url, status, form_data";

  // One job has several Greenhouse addresses (boards., job-boards.)
  if (greenhouse) {
    const { rows } = await pool.query(
      `SELECT ${columns} FROM ${table} WHERE application_url ILIKE $1 ORDER BY id DESC`,
      [`%greenhouse.io/%/jobs/${greenhouse.job}%`]
    );
    return rows.filter(row => {
      const other = greenhouseJob(row.application_url);
      return other?.board === greenhouse.board && other.job === greenhouse.job;
    });
  }

  const result = await pool.query(
    `SELECT ${columns} FROM ${table}
     WHERE lower(application_url) LIKE $1 OR lower(application_url) LIKE $2`,
    [`https://${page.host}/%`, `https://www.${page.host}/%`]
  );

  return result.rows.filter(row => jobKey(row.application_url) === page.key);
}

// SmartRecruiters' address names the company: ".../company/Intuitive/..."
// or "jobs.smartrecruiters.com/NorthwesternMedicine/744..."
export function smartRecruitersCompany(url: string): string | null {
  const name = url.match(
    /^https:\/\/jobs\.smartrecruiters\.com\/(?:oneclick-ui\/company\/)?([A-Za-z0-9_-]+)\//
  )?.[1];
  return name ? name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ") : null;
}

// A company name for a page the job list does not know. Hosted career
// sites (Oracle Cloud "eeho.fa.us2.oraclecloud.com") have meaningless
// hosts: the job list's company on the same host, else the page
// title's "... - Oracle Careers", else the host's first word.
async function companyFor(host: string, pageTitle: string, url: string): Promise<string> {
  const named = smartRecruitersCompany(url);
  if (named) return named;

  const known = await pool.query(
    `SELECT DISTINCT company_name FROM jobs WHERE lower(application_url) LIKE $1 LIMIT 2`,
    [`https://${host}/%`]
  );
  if (known.rows.length === 1) return known.rows[0].company_name;

  const fromTitle = pageTitle.match(/[-|–]\s*([^-|–]{2,40}?)\s+Careers\s*$/i)?.[1]?.trim();
  if (fromTitle) return fromTitle;

  const word = host.replace(/^(?:careers|jobs|apply|boards)\./, "").split(".")[0] ?? host;
  return word.charAt(0).toUpperCase() + word.slice(1);
}

// "Personal Info - Intern Conversion - Engineer - Oracle Careers" -> "Intern Conversion - Engineer"
export function cleanTitle(pageTitle: string, company: string): string {
  return pageTitle
    .replace(/\s*[-|–]\s*[^-|–]*careers?\s*$/i, "")
    .replace(
      /^(?:personal info(?:rmation)?|my information|contact info(?:rmation)?|application|apply)\s*[-|–:]\s*/i,
      ""
    )
    .replace(new RegExp(`\\s*[-|–]\\s*${company.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i"), "")
    .trim();
}

// Company and title in a form's page title: "Job Application for Software
// Engineer Intern at Acme" (Greenhouse), "Acme - Software Engineer" (Lever)
export function boardTitle(url: string, pageTitle: string): { title: string; company: string } | null {
  const greenhouse = greenhouseJob(url) && pageTitle.match(/^Job Application for (.+) at (.+?)\s*$/i);
  if (greenhouse) return { title: greenhouse[1]!, company: greenhouse[2]! };
  const lever = platformFor(url)?.name === "lever" && pageTitle.match(/^(.+?)\s+[-–]\s+(.+?)\s*$/);
  return lever ? { title: lever[2]!, company: lever[1]! } : null;
}

// The application for this page; created (manual_review) the first
// time, linked to the job when the app knows it
async function applicationFor(url: string, pageTitle: string) {
  const [existing] = await findByKey("applications", url);
  if (existing) {
    // The user fills this Greenhouse or Lever job now: the app must not prepare
    // and send it too
    if (platformFor(url) && ["queued", "failed", "job_closed"].includes(existing.status)) {
      await pool.query(
        `UPDATE applications SET status = 'manual_review', last_error = NULL, updated_at = NOW()
        WHERE id = $1 AND status IN ('queued', 'failed', 'job_closed')`,
        [existing.id]
      );
    }
    return existing;
  }

  const page = pageKey(url)!;
  const [job] = await findByKey("jobs", url);
  const named = boardTitle(url, pageTitle);
  const company = job?.company_name ?? named?.company ?? (await companyFor(page.host, pageTitle, url));

  await pool.query(
    `
    INSERT INTO applications (job_id, company_name, title, application_url, status, form_data)
    VALUES ($1, $2, $3, $4, 'manual_review', '{"platform": "page"}'::jsonb)
    ON CONFLICT DO NOTHING
  `,
    [
      job ? String(job.id) : `page:${page.host}${page.key}`,
      company,
      job?.title ?? named?.title ?? (cleanTitle(pageTitle, company).slice(0, 200) || "(company site)"),
      job?.application_url ?? url.split(/[?#]/)[0]
    ]
  );

  const [created] = await findByKey("applications", url);
  return created;
}

// The answers for the form on this page
export async function pageAnswers(url: string, pageTitle: string, input: ExtensionQuestion[]) {
  if (!isFillable(url)) throw new Error("Not a job application page");

  const app = await applicationFor(url, pageTitle);
  if (!app) throw new Error("No application for this page");

  const [job] = await findByKey("jobs", url);
  // What the app prepared for a Greenhouse or Lever job stays as it is: it may
  // still be sent from there
  const prepared =
    platformFor(url) !== null && app.form_data?.platform !== "page" && Array.isArray(app.form_data?.answers);
  return {
    ...(await answerForApplication(app, input, "page", job?.description, !prepared)),
    company: app.company_name
  };
}

// A cover letter for the job on this page, for a form that asks for
// one: written once by AI from the resume and the job description
// (checked by code, coverLetter.ts), kept on the application and as a
// PDF outside the repository, and given again on the next fill. The
// extension uploads the PDF or types the text, outlined yellow.
export async function pageCoverLetter(
  url: string,
  pageTitle: string
): Promise<{ name: string; base64: string; text: string } | { error: string }> {
  if (!isFillable(url)) return { error: "Not a job application page" };
  const app = await applicationFor(url, pageTitle);
  if (!app) return { error: "No application for this page" };

  const profile = await loadProfile();
  const saved = app.form_data?.coverLetter;
  let paragraphs: string[] = Array.isArray(saved?.paragraphs) ? saved.paragraphs.map(String) : [];
  let file: string | null = typeof saved?.file === "string" ? saved.file : null;
  const pdf = file ? await readFile(file).catch(() => null) : null;

  if (!paragraphs.length || !pdf) {
    if (!paragraphs.length) {
      const [job] = await findByKey("jobs", url);
      const letter = await writeCoverLetter({
        profile,
        resume: await readFile("resume.txt", "utf8").catch(() => ""),
        company: app.company_name,
        title: app.title,
        jobDescription: typeof job?.description === "string" ? job.description : ""
      });
      if (!letter)
        return { error: "The AI couldn't write a cover letter that passed the checks. Write it yourself." };
      paragraphs = letter.paragraphs;
    }
    file = await saveCoverLetterPdf({ paragraphs, provider: "" }, profile, app.company_name, Number(app.id));
    await pool.query(
      `UPDATE applications SET form_data = form_data || $2::jsonb, updated_at = NOW() WHERE id = $1`,
      [app.id, JSON.stringify({ coverLetter: { paragraphs, file, writtenAt: new Date().toISOString() } })]
    );
  }

  const bytes = pdf ?? (await readFile(file!));
  const p = profile.personal;
  const text = [
    `Dear ${app.company_name} Hiring Team,`,
    ...paragraphs,
    `Sincerely,\n${p.firstName} ${p.lastName}`
  ].join("\n\n");
  return { name: path.basename(file!), base64: bytes.toString("base64"), text };
}

// The user submitted the page and pressed "I submitted this"
export async function markPageSubmitted(url: string): Promise<{ ok: boolean; company?: string }> {
  if (!isFillable(url)) return { ok: false };

  const [app] = await findByKey("applications", url);
  if (!app) return { ok: false };

  const result = await pool.query(
    `
    UPDATE applications
    SET status = 'submitted', submitted_at = NOW(), last_error = NULL, updated_at = NOW(),
        form_data = form_data || jsonb_build_object(
          'approval', jsonb_build_object('state', 'approved', 'approvedAt', NOW(), 'via', 'extension'),
          'submission', jsonb_build_object('confirmedAt', NOW(), 'confirmationUrl', $2::text, 'via', 'extension')
        )
    WHERE id = $1 AND status NOT IN ('submitted', 'job_closed')
  `,
    [app.id, url.slice(0, 500)]
  );

  return { ok: result.rowCount === 1 || app.status === "submitted", company: app.company_name };
}
