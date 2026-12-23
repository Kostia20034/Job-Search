/*
 * Counting missed fields
 *
 * In plain words: notes which questions the app could not answer, so the developer knows what to
 * improve. The user's answers are never saved here.
 */

import { pool } from "./connection.js";

// Fields the app missed, for fixing the code (sql/field_issues.sql).
// Labels, types and options only: never the user's values.

// One missed field
export type FieldIssue = {
  platform: string;
  host: string;
  label: string;
  type?: string | null | undefined;
  reason: string;
  options?: string[] | undefined;
  applicationId?: number | null | undefined;
};

// Records issues; the same field on the same site only counts up.
// Never throws: tracking must not break filling or saving.
export async function recordFieldIssues(issues: FieldIssue[]): Promise<void> {
  for (const issue of issues.slice(0, 100)) {
    const label = issue.label.replace(/\s+/g, " ").trim().slice(0, 300);
    if (!label) continue;

    try {
      await pool.query(
        `
        INSERT INTO field_issues (platform, host, label, type, reason, options, application_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT (platform, host, label, reason) DO UPDATE
        SET count = field_issues.count + 1,
            last_seen = NOW(),
            type = EXCLUDED.type,
            options = EXCLUDED.options,
            application_id = COALESCE(EXCLUDED.application_id, field_issues.application_id)
      `,
        [
          issue.platform,
          issue.host.toLowerCase(),
          label,
          issue.type ?? null,
          issue.reason,
          (issue.options ?? []).slice(0, 40).map(o => String(o).slice(0, 120)),
          issue.applicationId ?? null
        ]
      );
    } catch (error) {
      console.log("Could not record field issue:", error instanceof Error ? error.message : error);
      return;
    }
  }
}

// The website name from a link ("https://jobs.lever.co/x" becomes "jobs.lever.co")
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}
