/*
 * Job descriptions from SmartRecruiters
 *
 * In plain words: SmartRecruiters is a website companies use to publish jobs. This file downloads
 * the description of one job.
 */

import { htmlToText } from "./htmlToText.js";
import { FETCH_HEADERS } from "./request.js";

// SmartRecruiters' public postings API:
// jobs.smartrecruiters.com/<Company>/<postingId>[-title]
export async function fetchSmartRecruiters(url: URL): Promise<string> {
  const [company, posting] = url.pathname.split("/").filter(Boolean);
  const id = /^\d+/.exec(posting ?? "")?.[0];
  if (!company || !id) throw new Error("Invalid SmartRecruiters job URL");

  const response = await fetch(
    `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(company)}/postings/${id}`,
    { headers: { ...FETCH_HEADERS, Accept: "application/json" }, signal: AbortSignal.timeout(15000) }
  );
  if (!response.ok) throw new Error(`SmartRecruiters error: ${response.status}`);

  const data = (await response.json()) as {
    jobAd?: { sections?: Record<string, { title?: string; text?: string }> };
  };
  const sections = data.jobAd?.sections ?? {};
  // The company's own blurb names no skills: left out
  return ["jobDescription", "qualifications", "additionalInformation"]
    .map(key => (sections[key]?.text ? htmlToText(sections[key]!.text!) : ""))
    .filter(Boolean)
    .join("\n\n");
}
