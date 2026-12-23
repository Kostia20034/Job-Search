/*
 * Job descriptions from Greenhouse
 *
 * In plain words: Greenhouse is a website companies use to publish jobs. This file downloads the
 * description of one job.
 */

import { htmlToText } from "./htmlToText.js";

// Takes the company and job number from the link and asks Greenhouse for the text
export async function fetchGreenhouse(url: URL): Promise<string> {
  const parts = url.pathname.split("/").filter(Boolean);

  const company = parts[0];
  const jobId = parts[2];

  if (!company || parts[1] !== "jobs" || !jobId) {
    throw new Error("Invalid Greenhouse URL");
  }

  const apiUrl = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(company)}/jobs/${encodeURIComponent(jobId)}`;

  const response = await fetch(apiUrl);

  if (!response.ok) {
    throw new Error(`Greenhouse error: ${response.status}`);
  }

  const data = (await response.json()) as {
    content?: string;
  };

  if (!data.content) {
    throw new Error("Greenhouse description missing");
  }

  return htmlToText(data.content);
}
