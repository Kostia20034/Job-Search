/*
 * Checking a downloaded job
 *
 * In plain words: the job lists come from outside, so each entry is checked for the needed details
 * before it is used.
 */

// What an entry in the public list looks like
export interface Job {
  id: string;
  title: string;
  company_name: string;
  category?: string;
  active: boolean;
  is_visible: boolean;
  url: string;
}

// True when an entry has all the needed details
export function isJob(value: unknown): value is Job {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const job = value as Record<string, unknown>;

  return (
    typeof job.id === "string" &&
    typeof job.title === "string" &&
    typeof job.company_name === "string" &&
    typeof job.url === "string" &&
    typeof job.active === "boolean" &&
    typeof job.is_visible === "boolean"
  );
}
