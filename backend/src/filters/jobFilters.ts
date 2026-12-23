/*
 * The search bar on the Today screen
 *
 * In plain words: remembers what the user is looking for (words in the title, place, remote, date,
 * internship or new grad) and turns it into a database search.
 */

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { pool } from "../database/connection.js";

// The filter bar on Today: job type, date posted, place (or remote) and
// a keyword. Kept in settings row 'job_filters' and applied in the
// database by job_wanted() (sql/job_filters.sql) as part of
// ELIGIBLE_JOB_SQL, so Today, the job check and the extension's job list
// all use the same filters; the date is applied by the Today list.
// U.S. only and hiding clearance / citizenship jobs stay on quietly.
// Hiding a job never deletes it: changing a filter applies at once.

// The two kinds of jobs in the lists
export const JOB_TYPES = ["internships", "newGrad"] as const;
// Date posted, in days (0 = any time)
export const DAYS = [1, 3, 7, 30, 0] as const;

// Everything the user can filter by
export type JobFilters = {
  types: string[];
  days: number;
  // As typed ("Chicago", "Illinois", "IL"); placeMatch is what is looked
  // for in the job's places, made from it
  place: string;
  placeMatch: string[];
  remote: boolean;
  keyword: string;
  // Without a keyword: titles with one of these words (software jobs)
  titleWords: string[];
  usOnly: boolean;
  hideClearance: boolean;
};

// The roles the app looks for when no keyword is typed
const SOFTWARE_TITLES = [
  "backend",
  "back-end",
  "back end",
  "software engineer",
  "software engineering",
  "software developer",
  "software development",
  "swe",
  "security engineer",
  "application security",
  "sdet",
  "qa automation",
  "test automation",
  "devops",
  "data engineer",
  "data engineering",
  "ai engineer",
  "ai engineering",
  "ml engineer",
  "ml engineering",
  "security engineering"
];

// The search before the user changes anything
export const DEFAULT_JOB_FILTERS: JobFilters = {
  types: [...JOB_TYPES],
  days: 7,
  place: "",
  placeMatch: [],
  remote: false,
  keyword: "",
  titleWords: SOFTWARE_TITLES,
  usOnly: true,
  hideClearance: true
};

// U.S. states and their short forms, so "Illinois" also finds "IL"
const STATES: Record<string, string> = {
  alabama: "al",
  alaska: "ak",
  arizona: "az",
  arkansas: "ar",
  california: "ca",
  colorado: "co",
  connecticut: "ct",
  delaware: "de",
  florida: "fl",
  georgia: "ga",
  hawaii: "hi",
  idaho: "id",
  illinois: "il",
  indiana: "in",
  iowa: "ia",
  kansas: "ks",
  kentucky: "ky",
  louisiana: "la",
  maine: "me",
  maryland: "md",
  massachusetts: "ma",
  michigan: "mi",
  minnesota: "mn",
  mississippi: "ms",
  missouri: "mo",
  montana: "mt",
  nebraska: "ne",
  nevada: "nv",
  "new hampshire": "nh",
  "new jersey": "nj",
  "new mexico": "nm",
  "new york": "ny",
  "north carolina": "nc",
  "north dakota": "nd",
  ohio: "oh",
  oklahoma: "ok",
  oregon: "or",
  pennsylvania: "pa",
  "rhode island": "ri",
  "south carolina": "sc",
  "south dakota": "sd",
  tennessee: "tn",
  texas: "tx",
  utah: "ut",
  vermont: "vt",
  virginia: "va",
  washington: "wa",
  "west virginia": "wv",
  wisconsin: "wi",
  wyoming: "wy",
  "district of columbia": "dc"
};

// Big cities the job lists write short, by state: "NYC", "SF", "LA".
// "=la" is the whole place, so "La Jolla" and Louisiana don't match.
const CITIES: { names: string[]; state: string; match: string[] }[] = [
  {
    names: ["new york", "new york city", "nyc"],
    state: "ny",
    match: ["nyc", "new york city", "new york, ny", "new york, new york"]
  },
  { names: ["san francisco", "sf"], state: "ca", match: ["sf", "san francisco"] },
  { names: ["los angeles", "la"], state: "ca", match: ["=la", "los angeles"] },
  {
    names: ["washington", "washington dc", "dc"],
    state: "dc",
    match: ["=dc", "washington dc", "washington, dc"]
  }
];

// What to look for in a job's places for a typed one, read by job_place() in
// sql/job_filters.sql: "Illinois" or "IL" finds "Chicago, IL" and "Illinois";
// "Chicago Illinois" finds "Chicago, IL"; "New York" also "NYC".
export function placeWords(place: string): string[] {
  const text = place
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/[\s,]+/g, " ")
    .trim()
    .replace(/ (?:usa|us|united states)$/, "");
  // Only U.S. jobs are listed anyway
  if (!text || ["usa", "us", "united states"].includes(text)) return [];
  const known = CITIES.find(c => c.names.includes(text));

  const state = Object.entries(STATES).find(([name, code]) => text === name || text === code);
  if (state) {
    const cities = CITIES.filter(c => c.state === state[1] || c === known).flatMap(c => c.match);
    return [...new Set([state[0], `, ${state[1]}`, ...cities])];
  }
  if (known) return known.match;

  // "Chicago IL", "Buffalo, New York": the city in that state (the longest
  // state name first: "west virginia" before "virginia")
  const end = Object.entries(STATES)
    .sort((a, b) => b[0].length - a[0].length)
    .find(([name, code]) => text.endsWith(` ${name}`) || text.endsWith(` ${code}`));
  if (!end) return [place.toLowerCase().replace(/\s+/g, " ").trim()];
  const [name, code] = end;
  const city = text.slice(0, -(text.endsWith(` ${name}`) ? name : code).length - 1);
  const short = CITIES.find(c => c.state === code && c.names.includes(city));
  return [...new Set([`${city}, ${code}`, `${city}, ${name}`, ...(short?.match ?? [])])];
}

const SQL_FILE = fileURLToPath(new URL("../../sql/job_filters.sql", import.meta.url));

// The filter function, and the filters saved again in today's shape (a
// new install gets the defaults; the older, longer filters are dropped)
export async function ensureJobFilters(): Promise<void> {
  await pool.query(await readFile(SQL_FILE, "utf8"));
  const row = (await pool.query(`SELECT value FROM settings WHERE name = 'job_filters'`)).rows[0];
  await saveJobFilters(row?.value ?? {});
}

// The saved search
export async function loadJobFilters(): Promise<JobFilters> {
  const row = (await pool.query(`SELECT value FROM settings WHERE name = 'job_filters'`)).rows[0];
  return cleanJobFilters(row?.value ?? {});
}

// Short plain text only
const plain = (value: unknown) =>
  typeof value === "string"
    ? value
        .replace(/[\u0000-\u001f]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 60)
    : "";

// Checks what was sent and replaces anything unusable with the default
export function cleanJobFilters(input: any): JobFilters {
  const types = Array.isArray(input?.types) ? JOB_TYPES.filter(t => input.types.includes(t)) : [...JOB_TYPES];
  const place = plain(input?.place);
  return {
    // Neither ticked would show nothing: both
    types: types.length ? types : [...JOB_TYPES],
    days: DAYS.includes(input?.days) ? input.days : DEFAULT_JOB_FILTERS.days,
    place,
    placeMatch: placeWords(place),
    remote: input?.remote === true,
    keyword: plain(input?.keyword),
    titleWords: SOFTWARE_TITLES,
    usOnly: input?.usOnly !== false,
    hideClearance: input?.hideClearance !== false
  };
}

// Saves the search and returns it as it was stored
export async function saveJobFilters(input: unknown): Promise<JobFilters> {
  const filters = cleanJobFilters(input);
  await pool.query(
    `
    INSERT INTO settings (name, value) VALUES ('job_filters', $1::jsonb)
    ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
  `,
    [JSON.stringify(filters)]
  );
  return filters;
}
