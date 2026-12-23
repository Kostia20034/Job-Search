/*
 * Measuring how well forms are filled
 *
 * In plain words: saves what happened to each field (filled, left empty, changed by the user) and
 * works out the success rate. The answers themselves are never saved.
 */

import { mkdir, readdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { pool } from "./connection.js";
import { hostOf } from "./fieldIssues.js";

// How well forms are filled (sql/fill_reports.sql), for the "Form filling"
// screen and for fixing the fillers. Never the user's answers.

// Everything that can happen to a field
const OUTCOMES = ["filled", "draft", "already", "empty", "could_not_fill", "corrected", "by_you"] as const;
type Outcome = (typeof OUTCOMES)[number];
type ReportField = { label: string; type: string; required: boolean; outcome: Outcome };
type Unseen = { label: string; type: string };

const FORMS = path.resolve("logs", "forms");
const KEEP_FORMS = 40;

// Shortens a text
const short = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
// Accepts only a proper list of items; anything else becomes an empty list
const list = (v: unknown) =>
  (Array.isArray(v) ? v : []).filter(x => x && typeof x === "object") as Record<string, unknown>[];
// The file name for a saved form
const formFile = (host: string, id: string) =>
  `auto-${host.replace(/[^a-z0-9.-]/gi, "")}-${id.slice(0, 8)}.txt`;

// `firstOnly`: keep the first report of this id (Workday repeats a step's
// report, and later ones would count what the user typed as filled)
export async function saveFillReport(
  url: string,
  input: { id?: unknown; fields?: unknown; unseen?: unknown; finished?: unknown; structure?: unknown },
  firstOnly = false
): Promise<boolean> {
  const id = typeof input.id === "string" && /^[\w-]{8,64}$/.test(input.id) ? input.id : null;
  const host = hostOf(url).toLowerCase();
  const fields: ReportField[] = list(input.fields)
    .slice(0, 150)
    .map(f => ({
      label: short(f.label, 200),
      type: short(f.type, 20),
      required: f.required === true,
      outcome: f.outcome as Outcome
    }))
    .filter(f => f.label && OUTCOMES.includes(f.outcome));
  const unseen: Unseen[] = list(input.unseen)
    .slice(0, 30)
    .map(f => ({ label: short(f.label, 200), type: short(f.type, 40) }));
  if (!id || !host || (!fields.length && !unseen.length)) return false;

  await pool.query(
    `
    INSERT INTO fill_reports (id, host, url, fields, unseen, finished)
    VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT (id) ${
      firstOnly
        ? "DO NOTHING"
        : `DO UPDATE
    SET fields = EXCLUDED.fields, unseen = EXCLUDED.unseen,
        finished = fill_reports.finished OR EXCLUDED.finished, updated_at = NOW()`
    }
  `,
    [
      id,
      host,
      url.split(/[?#]/)[0]!.slice(0, 500),
      JSON.stringify(fields),
      JSON.stringify(unseen),
      input.finished === true
    ]
  );

  // How the form is built, read before anything was filled
  if (typeof input.structure === "string" && input.structure) {
    await mkdir(FORMS, { recursive: true });
    await writeFile(
      path.join(FORMS, formFile(host, id)),
      `${url.split(/[?#]/)[0]}\n\n${input.structure}`,
      "utf8"
    );
    await dropOldForms();
  }
  return true;
}

// Only the files saved by themselves; the ones the user saved stay
async function dropOldForms() {
  const { stat } = await import("node:fs/promises");
  const names = (await readdir(FORMS)).filter(f => f.startsWith("auto-"));
  if (names.length <= KEEP_FORMS) return;
  const dated = await Promise.all(
    names.map(async name => ({ name, at: (await stat(path.join(FORMS, name))).mtimeMs }))
  );
  for (const { name } of dated.sort((a, b) => b.at - a.at).slice(KEEP_FORMS))
    await unlink(path.join(FORMS, name));
}

// The outcomes in plain words
const PLAIN: Record<string, string> = {
  empty: "left empty",
  could_not_fill: "knew the answer, could not put it in",
  corrected: "you changed my answer",
  by_you: "you filled it",
  unseen: "I did not see this field"
};

// What went wrong on one form. Optional fields left empty are fine.
function problems(fields: ReportField[], unseen: Unseen[]) {
  return [
    ...fields
      .filter(
        f =>
          ["could_not_fill", "corrected", "by_you"].includes(f.outcome) ||
          (f.outcome === "empty" && f.required)
      )
      .map(f => ({ label: f.label, type: f.type, required: f.required, why: f.outcome as string })),
    ...unseen.map(f => ({ label: f.label || "(no name)", type: f.type, required: false, why: "unseen" }))
  ].map(p => ({ ...p, reason: PLAIN[p.why]! }));
}

// Required fields the app filled itself, of those that were empty
function score(fields: ReportField[]) {
  const asked = fields.filter(f => f.required && f.outcome !== "already");
  return {
    required: asked.length,
    filled: asked.filter(f => f.outcome === "filled" || f.outcome === "draft").length
  };
}

// The results of the last days, form by form
export async function fillSummary(days = 30) {
  const { rows } = await pool.query(
    `SELECT id, host, url, fields, unseen, finished, updated_at FROM fill_reports
     WHERE updated_at > NOW() - make_interval(days => $1) ORDER BY updated_at DESC LIMIT 500`,
    [days]
  );
  const forms = rows.map(r => ({
    id: r.id as string,
    host: r.host as string,
    url: r.url as string,
    finished: r.finished as boolean,
    at: r.updated_at as Date,
    ...score(r.fields),
    missed: problems(r.fields, r.unseen)
  }));

  const often = new Map<
    string,
    { label: string; type: string; reason: string; count: number; hosts: string[] }
  >();
  for (const form of forms)
    for (const m of form.missed) {
      const key = `${m.label.toLowerCase()}|${m.type}|${m.why}`;
      const seen = often.get(key) ?? { label: m.label, type: m.type, reason: m.reason, count: 0, hosts: [] };
      seen.count++;
      if (!seen.hosts.includes(form.host)) seen.hosts.push(form.host);
      often.set(key, seen);
    }
  return {
    days,
    required: forms.reduce((n, f) => n + f.required, 0),
    filled: forms.reduce((n, f) => n + f.filled, 0),
    count: forms.length,
    forms: forms.slice(0, 50),
    often: [...often.values()].sort((a, b) => b.count - a.count).slice(0, 30)
  };
}

// A share as a percentage, for example "87%"
export const percent = (filled: number, required: number) =>
  required ? `${Math.round((100 * filled) / required)}%` : "-";

// The same as text: `npm run fills`, and "Copy report" on the screen
export async function fillReportText(days = 30): Promise<string> {
  const s = await fillSummary(days);
  const lines = [
    `# Form filling, last ${days} days`,
    "",
    `${s.count} form(s); ${s.filled} of ${s.required} required fields filled (${percent(s.filled, s.required)})`,
    "",
    "## Missed most often",
    ""
  ];
  for (const m of s.often)
    lines.push(`- ${m.count}x **${m.label}** (${m.type}): ${m.reason}; ${m.hosts.slice(0, 4).join(", ")}`);
  if (!s.often.length) lines.push("Nothing missed.");
  lines.push("", "## Forms, newest first", "");
  for (const f of s.forms) {
    lines.push(
      `### ${f.host}: ${f.filled} of ${f.required} (${percent(f.filled, f.required)})${f.finished ? "" : ", not sent yet"}`,
      f.url,
      `Form: logs/forms/${formFile(f.host, f.id)} (only if something was missed)`,
      ...f.missed.map(m => `- ${m.required ? "* " : ""}${m.label} (${m.type}): ${m.reason}`),
      ""
    );
  }
  return lines.join("\n") + "\n";
}
