/*
 * Saved answers for Greenhouse forms
 *
 * In plain words: Greenhouse is a website many companies use to collect applications. This file
 * finds what the app already saved for such a form, so the extension can fill it in.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { pool } from "../database/connection.js";

// Greenhouse forms filled by the extension in the user's own browser
// (extension/greenhouse-fill.js), from what the app prepared: on
// job-boards.greenhouse.io, and inside a company's own careers page
// that shows Greenhouse's form in a frame (relaypro.com/careers →
// job-boards.greenhouse.io/embed/job_app?for=relaypro&token=…). The
// user checks the form and clicks Submit; the thanks message is
// reported back here.

// Applications that are not sent yet
const OPEN_STATUSES = ["ready_for_review", "approved", "manual_review"];

// Board and job number from any Greenhouse form address
export function greenhouseJob(url: string): { board: string; job: string } | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || !/^(?:job-)?boards(?:\.eu)?\.greenhouse\.io$/i.test(u.hostname))
      return null;
    const board = u.searchParams.get("for");
    const token = u.searchParams.get("token");
    if (/^\/embed\/job_app(?:\/|$)/i.test(u.pathname) && board && token && /^\d+$/.test(token)) {
      return { board: board.toLowerCase(), job: token };
    }
    const m = /^\/([\w-]+)\/jobs\/(\d+)/i.exec(u.pathname);
    return m ? { board: m[1]!.toLowerCase(), job: m[2]! } : null;
  } catch {
    return null;
  }
}

// The open application prepared for this form, if any
async function applicationFor(url: string) {
  const key = greenhouseJob(url);
  if (!key) return null;
  const rows = (
    await pool.query(
      `SELECT id, company_name, title, application_url, status, form_data FROM applications
     WHERE application_url ILIKE $1 AND status = ANY($2::text[])
     ORDER BY updated_at DESC`,
      [`%greenhouse.io/%/jobs/${key.job}%`, OPEN_STATUSES]
    )
  ).rows;
  return (
    rows.find(
      r =>
        greenhouseJob(r.application_url)?.board === key.board &&
        greenhouseJob(r.application_url)?.job === key.job
    ) ?? null
  );
}

type Field = { id: string; type: string; label?: string; value: string };

// Everything the extension needs to fill this form; null when the app
// has not prepared it (then the page is left alone)
export async function greenhouseFillData(url: string) {
  const row = await applicationFor(url);
  if (!row) return null;
  const data = row.form_data ?? {};

  const fields: Field[] = [];
  // Profile fields as prepared (name, contact, location, education,
  // voluntary self-identification); files are sent separately
  for (const f of Array.isArray(data.standardFields) ? data.standardFields : []) {
    if (f?.type !== "file" && typeof f?.value === "string" && f.value.trim())
      fields.push({ id: f.id, type: f.type, value: f.value });
  }
  // What the user corrected in review wins
  for (const o of Array.isArray(data.standardOverrides) ? data.standardOverrides : []) {
    if (typeof o?.id === "string" && typeof o?.value === "string") {
      const at = fields.findIndex(f => f.id === o.id);
      const field = { id: o.id, type: at >= 0 ? fields[at]!.type : (o.type ?? "text"), value: o.value };
      if (at >= 0) fields[at] = field;
      else fields.push(field);
    }
  }
  for (const a of Array.isArray(data.answers) ? data.answers : []) {
    if (a?.status !== "needs_user_input" && typeof a?.value === "string" && a.value.trim()) {
      fields.push({ id: a.id, type: a.type, label: a.label, value: a.value });
    }
  }

  // The cover letter the app wrote (a PDF in the documents folder)
  const letter = (Array.isArray(data.reviewFiles) ? data.reviewFiles : []).find(
    (f: any) => f?.id === "cover_letter"
  );
  let coverLetter: { name: string; base64: string } | null = null;
  if (letter?.file && /\.pdf$/i.test(letter.file)) {
    coverLetter = await readFile(letter.file)
      .then(bytes => ({ name: path.basename(letter.file), base64: bytes.toString("base64") }))
      .catch(() => null);
  }

  return {
    id: Number(row.id),
    company: row.company_name as string,
    title: row.title as string,
    fields,
    coverLetter
  };
}

// The user clicked Submit and Greenhouse thanked them
export async function greenhouseApplicationId(url: string): Promise<number | null> {
  const row = await applicationFor(url);
  return row ? Number(row.id) : null;
}
