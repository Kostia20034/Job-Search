/*
 * Choosing how to read a job description
 *
 * In plain words: every job website works differently. This file looks at the link and picks the
 * right reader for it.
 */

import { fetchGreenhouse } from "./greenhouseFetcher.js";
import { fetchAshby } from "./ashbyFetcher.js";
import { fetchLever } from "./leverFetcher.js";
import { fetchWorkday } from "./workdayFetcher.js";
import { fetchSmartRecruiters } from "./smartRecruitersFetcher.js";
import { fetchJobPage } from "./pageFetcher.js";

// The description of any job as plain text; an error when there is none
export async function fetchJobDescription(url: string): Promise<string> {
  const parsedUrl = new URL(url);
  const hostname = parsedUrl.hostname.toLowerCase();

  if (parsedUrl.protocol !== "https:") {
    throw new Error("Unsupported protocol");
  }

  let fetcher: ((url: URL) => Promise<string>) | null = null;

  if (
    ["boards.greenhouse.io", "job-boards.greenhouse.io", "job-boards.eu.greenhouse.io"].includes(hostname)
  ) {
    fetcher = fetchGreenhouse;
  } else if (hostname === "jobs.ashbyhq.com") {
    fetcher = fetchAshby;
  } else if (hostname === "jobs.lever.co" || hostname === "jobs.eu.lever.co") {
    fetcher = fetchLever;
  } else if (hostname.endsWith(".myworkdayjobs.com") || hostname.endsWith(".myworkdaysite.com")) {
    fetcher = fetchWorkday;
  } else if (hostname === "jobs.smartrecruiters.com") {
    fetcher = fetchSmartRecruiters;
  } else {
    // Any other site: the posting block in the page, when it has one
    fetcher = fetchJobPage;
  }

  const description = await fetcher(parsedUrl);

  if (!description.trim()) {
    throw new Error("Empty job description");
  }

  return description;
}
