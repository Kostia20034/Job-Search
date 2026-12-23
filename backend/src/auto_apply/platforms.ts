/*
 * Recognising application websites
 *
 * In plain words: tells from a link whether a job is on Greenhouse or Lever, two websites many
 * companies use to collect applications.
 */

// Greenhouse and Lever job links, known by their host. Workday is
// checked by api/workday.ts isWorkdayUrl; every other site is a
// company site.
export type Platform = { name: "greenhouse" | "lever" };

// The web addresses that belong to each platform
const HOSTS: Record<Platform["name"], string[]> = {
  greenhouse: [
    "boards.greenhouse.io",
    "job-boards.greenhouse.io",
    "boards.eu.greenhouse.io",
    "job-boards.eu.greenhouse.io"
  ],
  lever: ["jobs.lever.co", "jobs.eu.lever.co"]
};

// The platform for an application URL, or null for any other site
export function platformFor(url: string): Platform | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  const name = (Object.keys(HOSTS) as Platform["name"][]).find(n => HOSTS[n].includes(parsed.hostname));
  return name ? { name } : null;
}

// A Lever job page's form: /company/<id> → /company/<id>/apply
export function leverApplyUrl(url: string): string {
  const parsed = new URL(url);
  if (/^\/[^/]+\/[0-9a-f-]{36}\/?$/i.test(parsed.pathname)) {
    parsed.pathname = parsed.pathname.replace(/\/?$/, "/apply");
  }
  return parsed.toString();
}
