/*
 * Report: questions the app missed
 *
 * In plain words: a tool for the developer. It lists the form fields the app could not fill, most
 * frequent first, so the most useful fix comes first.
 */

import { writeFile } from "node:fs/promises";

import { pool } from "./database/connection.js";

// Lists missed fields, most frequent first, for fixing the code.
//   npm run issues                 last 14 days
//   npm run issues -- 2026-12-12   since a date (e.g. the last fix)
// Writes logs/field-issues.md as well.

// Why a field was missed, in words
const REASON: Record<string, string> = {
  user_filled: "user filled it by hand",
  empty_after_fill: "still empty after filling",
  sensitive: "kept for the user (sensitive)",
  no_options: "options not read",
  ai_needs_input: "AI could not answer",
  fill_failed: "filling failed",
  missing_after_verify: "empty at verification"
};

// Reads the missed fields from the database, groups them and writes the report
async function main() {
  const since = process.argv[2] ?? new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10);

  const { rows } = await pool.query(
    `
    SELECT platform, label, type, reason,
           sum(count)::int AS count,
           count(DISTINCT host)::int AS sites,
           (array_agg(host ORDER BY last_seen DESC))[1:3] AS hosts,
           (array_agg(array_to_string(options[1:8], ' / ') ORDER BY last_seen DESC))[1] AS options,
           (array_agg(application_id ORDER BY last_seen DESC) FILTER (WHERE application_id IS NOT NULL))[1:3] AS apps,
           max(last_seen) AS last_seen
    FROM field_issues
    WHERE last_seen >= $1::date
    GROUP BY platform, label, type, reason
    ORDER BY platform, sum(count) DESC, max(last_seen) DESC
  `,
    [since]
  );

  const lines = [`# Missed fields since ${since}`, ""];
  let platform = "";

  for (const r of rows) {
    if (r.platform !== platform) {
      platform = r.platform;
      lines.push(`## ${platform}`, "");
    }
    const options = r.options ? ` — options: ${r.options}` : "";
    const apps = r.apps?.length ? ` — apps #${r.apps.join(", #")}` : "";
    lines.push(
      `- ${r.count}× **${r.label}** (${r.type ?? "?"}) — ${REASON[r.reason] ?? r.reason}` +
        ` — ${r.sites} site(s): ${r.hosts.join(", ")}${apps}${options}`
    );
  }

  if (!rows.length) lines.push("Nothing missed.");

  const report = lines.join("\n") + "\n";
  await writeFile("logs/field-issues.md", report);
  console.log(report);
}

main()
  .catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
