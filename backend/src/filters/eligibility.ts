/*
 * Which jobs the user can apply to
 *
 * In plain words: leaves out jobs the user already applied to, jobs outside the U.S., and jobs
 * that need a security clearance or U.S. citizenship.
 */

// Jobs that need a security clearance or U.S. citizenship. While the user
// hides them (Settings, on by default) they are never queued (title, stored
// description, or the job list's "U.S. Citizenship is Required") and
// are stopped when the opened page asks for either. "U.S. person"
// (export control) is not citizenship and is not matched.

// Phrases that mean a clearance or citizenship is needed
const CLEARANCE =
  /security clearance|clearance (?:is )?required|secret clearance|ts\/sci|top secret|dod clearance|public trust|u\.?s\.? citizenship (?:is )?required|requires? u\.?s\.? citizenship|must be (?:a )?u\.?s\.? citizens?|u\.?s\.? citizens? only|only u\.?s\.? citizens/i;

// True when a text asks for a clearance or citizenship
export function requiresClearance(text: string): boolean {
  return CLEARANCE.test(text);
}

// Same check in PostgreSQL (POSIX regex, case-insensitive with ~*)
export const CLEARANCE_SQL =
  "security clearance|clearance (is )?required|secret clearance|ts/sci|top secret|dod clearance|public trust|" +
  "u\\.?s\\.? citizenship (is )?required|requires? u\\.?s\\.? citizenship|must be (a )?u\\.?s\\.? citizens?|u\\.?s\\.? citizens? only|only u\\.?s\\.? citizens";
// Job titles also say it in one word: "Cleared Software Engineer"
export const CLEARANCE_TITLE_SQL = `${CLEARANCE_SQL}|\\ycleared\\y`;

// Puts one of our own fixed texts safely into a database query
const literal = (value: string) => `'${value.replace(/'/g, "''")}'`;

// A switch of the user's job filters, on when never saved
const filterOn = (name: "usOnly" | "hideClearance") =>
  `COALESCE((SELECT (value->>'${name}')::boolean FROM settings WHERE name = 'job_filters'), TRUE)`;

// In the U.S., or the user looks everywhere
export const PLACE_SQL = `(NOT ${filterOn("usOnly")} OR job_in_us(j.locations))`;

// SQL condition for a job (alias j) the user may apply to: active,
// wanted by the user's job filters (job_wanted(), sql/job_filters.sql,
// which reads them from the settings table), in the U.S. and without
// clearance or citizenship unless the user wants those too, and not applied to (or skipped) yet. Built from the
// constants above only, never from user input.
export const ELIGIBLE_JOB_SQL = `
  j.active = TRUE
  AND job_wanted(j.source_feed, j.category, j.title, j.locations, j.raw_data)
  AND ${PLACE_SQL}
  AND (NOT ${filterOn("hideClearance")} OR (
    j.title !~* ${literal(CLEARANCE_TITLE_SQL)}
    AND COALESCE(j.description, '') !~* ${literal(CLEARANCE_SQL)}
    AND COALESCE(j.raw_data->>'sponsorship', '') !~* 'citizenship'))
  AND NOT EXISTS (
    SELECT 1 FROM applications a
    WHERE a.job_id = j.id::text OR a.application_url = j.application_url
  )
  AND NOT EXISTS (
    -- The same job posted again (other Workday site, other link):
    -- same company and title, and a location in common (or none
    -- known). Same title in other cities is a different job.
    SELECT 1 FROM applications a
    LEFT JOIN jobs o ON o.id::text = a.job_id
    WHERE lower(a.company_name) = lower(j.company_name)
      AND lower(a.title) = lower(j.title)
      AND (o.locations IS NULL OR cardinality(o.locations) = 0
           OR cardinality(j.locations) = 0 OR o.locations && j.locations)
  )`;

// "New": posted today or yesterday (posting dates have no time)
export const NEW_JOB_SQL = "j.posted_at >= current_date - 1";
