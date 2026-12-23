/*
 * Job descriptions from Lever
 *
 * In plain words: Lever is a website companies use to publish jobs. This file downloads the
 * description of one job.
 */

import { htmlToText } from "./htmlToText.js";

// Lever splits a description into parts (introduction, lists, closing); they are put together here
export async function fetchLever(url: URL): Promise<string> {
  const parts = url.pathname.split("/").filter(Boolean);

  const company = parts[0];
  const jobId = parts[1];

  if (!company || !jobId) {
    throw new Error("Invalid Lever URL");
  }

  const apiHost = url.hostname === "jobs.eu.lever.co" ? "https://api.eu.lever.co" : "https://api.lever.co";

  const apiUrl = `${apiHost}/v0/postings/${encodeURIComponent(company)}/${encodeURIComponent(jobId)}?mode=json`;

  const response = await fetch(apiUrl);

  if (!response.ok) {
    throw new Error(`Lever error: ${response.status}`);
  }

  const data = (await response.json()) as {
    descriptionPlain?: string;
    description?: string;
    additionalPlain?: string;
    lists?: Array<{
      text: string;
      content: string;
    }>;
  };

  const sections: string[] = [];

  if (data.descriptionPlain) {
    sections.push(data.descriptionPlain);
  } else if (data.description) {
    sections.push(htmlToText(data.description));
  }

  if (Array.isArray(data.lists)) {
    for (const list of data.lists) {
      sections.push(`${list.text}\n${htmlToText(list.content)}`);
    }
  }

  if (data.additionalPlain) {
    sections.push(data.additionalPlain);
  }

  return sections.join("\n\n").trim();
}
