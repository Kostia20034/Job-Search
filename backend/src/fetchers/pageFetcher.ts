/*
 * Job descriptions from any other website
 *
 * In plain words: many company sites include a hidden, standard summary of the job for search
 * engines like Google. This file reads that summary.
 */

import { htmlToText } from "./htmlToText.js";
import { FETCH_HEADERS } from "./request.js";

// Any other company site: many pages carry the posting in a standard
// block (schema.org JobPosting in JSON-LD, read by search engines). No
// browser: a page that builds itself with scripts has no description here.
export async function fetchJobPage(url: URL): Promise<string> {
  const response = await fetch(url, {
    headers: { ...FETCH_HEADERS, Accept: "text/html" },
    redirect: "follow",
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`Job page error: ${response.status}`);
  const description = jobPostingDescription((await response.text()).slice(0, 3_000_000));
  if (!description) throw new Error("No JobPosting on the page");
  return description;
}

// The description of the first JobPosting in the page's JSON-LD blocks
export function jobPostingDescription(html: string): string | null {
  for (const block of html.matchAll(
    /<script[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi
  )) {
    let data: unknown;
    try {
      data = JSON.parse(block[1]!.trim());
    } catch {
      continue;
    }
    const found = findPosting(data);
    if (found) return htmlToText(found);
  }
  return null;
}

// Looks for the job summary, also inside lists and groups
function findPosting(data: unknown): string | null {
  if (Array.isArray(data)) {
    for (const item of data) {
      const found = findPosting(item);
      if (found) return found;
    }
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const node = data as Record<string, unknown>;
  const type = node["@type"];
  if (
    (type === "JobPosting" || (Array.isArray(type) && type.includes("JobPosting"))) &&
    typeof node.description === "string" &&
    node.description.trim()
  ) {
    return node.description;
  }
  return node["@graph"] ? findPosting(node["@graph"]) : null;
}
