import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { pool } from "../database/connection.js";

// Settings → "Which jobs I look for". Kept in settings row 'job_filters'
// and applied in the database by job_wanted() (sql/job_filters.sql) as
// part of ELIGIBLE_JOB_SQL, so Today, the morning routine, the
// extension's job list all use the same filters.
// Hiding a job never deletes it: changing a filter applies at once.

export const JOB_TYPES = ["internships", "newGrad"] as const;
export const JOB_FIELDS = ["Software", "AI/ML/Data", "Hardware", "Product", "Quant", "Other"] as const;
export const DEGREES = ["Bachelor's", "Master's", "PhD"] as const;

export type JobFilters = {
  types: string[];
  fields: string[];
  titleWords: string[];
  excludeWords: string[];
  places: string[];
  needSponsorship: boolean;
  degree: string | null;
  // Both were fixed rules once: on until the user turns them off
  usOnly: boolean;
  hideClearance: boolean;
};

// The roles the app looked for before filters existed, so nothing
// changes until the user edits them
export const DEFAULT_JOB_FILTERS: JobFilters = {
  types: [...JOB_TYPES],
  fields: [...JOB_FIELDS],
  titleWords: [
    "backend", "back-end", "back end", "software engineer", "software engineering", "software developer",
    "software development", "swe", "security engineer", "application security", "sdet", "qa automation",
    "test automation", "devops", "data engineer", "data engineering", "ai engineer", "ai engineering",
    "ml engineer", "ml engineering", "security engineering"
  ],
  excludeWords: [],
  places: [],
  needSponsorship: false,
  degree: null,
  usOnly: true,
  hideClearance: true
};

const SQL_FILE = fileURLToPath(new URL("../../sql/job_filters.sql", import.meta.url));

// The filter function, and the default filters on a new install
export async function ensureJobFilters(): Promise<void> {
  await pool.query(await readFile(SQL_FILE, "utf8"));
  await pool.query(
    `INSERT INTO settings (name, value) VALUES ('job_filters', $1::jsonb) ON CONFLICT (name) DO NOTHING`,
    [JSON.stringify(DEFAULT_JOB_FILTERS)]
  );
}

export async function loadJobFilters(): Promise<JobFilters> {
  const row = (await pool.query(`SELECT value FROM settings WHERE name = 'job_filters'`)).rows[0];
  return { ...DEFAULT_JOB_FILTERS, ...(row?.value ?? {}) };
}

// Words and places: short plain text only
function list(value: unknown, lower = false): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const item of value) {
    const plain = String(item ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
    const text = lower ? plain.toLowerCase() : plain;
    if (text && !/[\u0000-\u001f]/.test(text)) seen.add(text);
    if (seen.size >= 60) break;
  }
  return [...seen];
}

export function cleanJobFilters(input: any): JobFilters {
  const pick = (value: unknown, allowed: readonly string[]) =>
    Array.isArray(value) ? allowed.filter(a => value.includes(a)) : [...allowed];
  return {
    types: pick(input?.types, JOB_TYPES),
    fields: pick(input?.fields, JOB_FIELDS),
    titleWords: list(input?.titleWords, true),
    excludeWords: list(input?.excludeWords, true),
    places: list(input?.places),
    needSponsorship: input?.needSponsorship === true,
    degree: DEGREES.includes(input?.degree) ? input.degree : null,
    usOnly: input?.usOnly !== false,
    hideClearance: input?.hideClearance !== false
  };
}

export async function saveJobFilters(input: unknown): Promise<JobFilters> {
  const filters = cleanJobFilters(input);
  await pool.query(`
    INSERT INTO settings (name, value) VALUES ('job_filters', $1::jsonb)
    ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
  `, [JSON.stringify({ ...filters, ...(filters.degree ? {} : { degree: undefined }) })]);
  return filters;
}
