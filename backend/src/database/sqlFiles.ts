import { readdir } from "node:fs/promises";

// The table files in sql/, in the order they must run: the main tables,
// the submissions history (email_replies points at it) and settings
// (job_filters.sql reads it) first, then the rest by name.
const FIRST = ["schema.sql", "submissions.sql", "settings.sql"];

export async function sqlFiles(dir = "sql"): Promise<string[]> {
  const rest = (await readdir(dir)).filter(f => f.endsWith(".sql") && !FIRST.includes(f)).sort();
  return [...FIRST, ...rest];
}
