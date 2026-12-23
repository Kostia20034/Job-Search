/*
 * "What was sent"
 *
 * In plain words: shows every answer in an application and where it came from (the profile, the
 * AI, an earlier answer or the user), so nothing is hidden.
 */

import { pool } from "../database/connection.js";

// "What was sent": every value the app put into an application and
// where it came from, so the user can see what it said about them.
// For Lever, Workday and company sites it is what the app filled; the
// user may have changed fields before pressing Submit.

// Where an answer came from, in plain words
const SOURCE: Record<string, string> = {
  Profile: "Your profile",
  AI: "AI draft",
  Reused: "Learned answer",
  User: "You",
  Agreement: "Agreement (you allowed it)",
  Default: "Your defaults"
};

// Readable names for the usual form fields
const STANDARD: Record<string, string> = {
  first_name: "First name",
  last_name: "Last name",
  preferred_name: "Preferred name",
  email: "Email",
  phone: "Phone",
  location: "Location",
  resume: "Resume",
  cover_letter: "Cover letter",
  linkedin: "LinkedIn",
  website: "Website",
  github: "GitHub",
  school: "School",
  degree: "Degree",
  discipline: "Major",
  name: "Full name",
  org: "Current company",
  urls_linkedin: "LinkedIn",
  urls_github: "GitHub",
  urls_portfolio: "Portfolio"
};

// Names some websites give to those same fields
const RENAMED: Record<string, string> = {
  "candidate-location": "Location",
  "location-input": "Location",
  "company-name": "Company",
  title: "Job title",
  "current-role": "Current job",
  school: "School",
  degree: "Degree",
  discipline: "Major",
  "start-date-year": "Start year",
  "start-year": "Start year",
  "start-date-month": "Start month",
  "start-month": "Start month",
  "end-date-year": "End year",
  "end-year": "End year",
  "end-date-month": "End month",
  "end-month": "End month",
  "eeo race": "Race",
  "eeo gender": "Gender",
  "eeo veteran": "Veteran status",
  "disability status": "Disability",
  "hispanic ethnicity": "Hispanic or Latino",
  "veteran status": "Veteran status",
  "gdpr processing consent given": "Data privacy consent",
  "urls github": "GitHub",
  "urls linkedin": "LinkedIn",
  "resume-upload-input": "Resume"
};
// Field codes in plain words: "lever_urls_GitHub" → "GitHub", "school--0" → "School"
export function fieldName(id: string): string {
  if (STANDARD[id]) return STANDARD[id]!;
  const key = id
    .replace(/^lever_/, "")
    .replace(/-+\d+(_\d+)?$/, "")
    .replace(/_/g, " ")
    .toLowerCase()
    .trim();
  const plain = RENAMED[key] ?? STANDARD[key.replace(/ /g, "_")] ?? key;
  return plain.replace(/^\w/, c => c.toUpperCase());
}
// Lists may be saved as JSON text ('["A","B"]'): shown as "A; B"
function text(v: unknown): string {
  if (typeof v === "string" && /^\s*\[.*\]\s*$/s.test(v)) {
    try {
      const list = JSON.parse(v);
      if (Array.isArray(list)) return text(list);
    } catch {
      /* plain text */
    }
  }
  return Array.isArray(v)
    ? v.map(String).join("; ")
    : v === true
      ? "Yes"
      : v === false
        ? "No"
        : String(v ?? "");
}

export type SentDetails = {
  company: string;
  title: string;
  status: string;
  url: string;
  sentAt: string | null;
  approval: string | null;
  fields: { label: string; value: string; source: string }[];
  coverLetter: boolean;
  byExtension: boolean;
};

// Everything saved for one application, ready to show
export async function sentDetails(id: number): Promise<SentDetails | null> {
  const row = (
    await pool.query(
      `
    SELECT company_name, title, status, application_url, submitted_at, form_data FROM applications WHERE id = $1
  `,
      [id]
    )
  ).rows[0];
  if (!row) return null;
  const fd = row.form_data ?? {};

  const standard = (Array.isArray(fd.standardFields) ? fd.standardFields : [])
    .filter((f: any) => f?.id && f.value !== undefined && f.value !== "" && f.type !== "file")
    .map((f: any) => ({
      label: fieldName(String(f.id)),
      value: text(f.value).slice(0, 2000),
      source: "Your profile"
    }));
  const answers = (Array.isArray(fd.answers) ? fd.answers : [])
    .filter((a: any) => a?.label && a.value !== undefined && a.value !== "" && a.value !== null)
    .map((a: any) => ({
      label: String(a.label)
        .replace(/\s*[*✱]\s*$/, "")
        .slice(0, 300),
      value: text(a.value).slice(0, 4000),
      source: SOURCE[String(a.source)] ?? String(a.source ?? "")
    }));

  const url = String(row.application_url);
  return {
    company: row.company_name,
    title: row.title,
    status: row.status,
    url,
    sentAt: row.submitted_at ? new Date(row.submitted_at).toISOString() : null,
    approval: fd.approval?.via ?? null,
    fields: [...standard, ...answers],
    coverLetter: Array.isArray(fd.coverLetter?.paragraphs) && fd.coverLetter.paragraphs.length > 0,
    byExtension: !/greenhouse\.io/i.test(url)
  };
}
