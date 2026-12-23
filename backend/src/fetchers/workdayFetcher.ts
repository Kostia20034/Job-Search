/*
 * Job descriptions from Workday
 *
 * In plain words: Workday is a website many large companies use to publish jobs. This file
 * downloads the description of one job.
 */

import { htmlToText } from "./htmlToText.js";
import { FETCH_HEADERS } from "./request.js";

// Workday has two kinds of links; both are turned into the address that gives the job's text
export async function fetchWorkday(url: URL): Promise<string> {
  const hostname = url.hostname.toLowerCase();
  const parts = url.pathname.split("/").filter(Boolean);

  let tenant: string;
  let site: string;
  let jobParts: string[];

  if (hostname.endsWith(".myworkdayjobs.com")) {
    tenant = hostname.split(".")[0] ?? "";

    // Remove optional language prefix
    if (/^[a-z]{2}-[a-z]{2}$/i.test(parts[0] ?? "")) {
      parts.shift();
    }

    site = parts.shift() ?? "";
    jobParts = parts;
  } else if (hostname.endsWith(".myworkdaysite.com")) {
    if (parts[0] !== "recruiting") {
      throw new Error("Invalid Workday URL");
    }

    tenant = parts[1] ?? "";
    site = parts[2] ?? "";
    jobParts = parts.slice(3);
  } else {
    throw new Error("Unsupported Workday domain");
  }

  if (!tenant || !site || jobParts[0] !== "job" || jobParts.length < 2) {
    throw new Error("Invalid Workday job URL");
  }

  const apiUrl = `${url.origin}/wday/cxs/${encodeURIComponent(tenant)}/${encodeURIComponent(site)}/${jobParts.join("/")}`;

  const response = await fetch(apiUrl, {
    headers: { ...FETCH_HEADERS, Accept: "application/json" },
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    throw new Error(`Workday error: ${response.status}`);
  }

  const data = (await response.json()) as {
    jobPostingInfo?: {
      jobDescription?: string;
    };
  };

  const html = data.jobPostingInfo?.jobDescription;

  if (!html) {
    throw new Error("Workday description missing");
  }

  return htmlToText(html);
}
