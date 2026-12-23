/*
 * Which job is this?
 *
 * In plain words: reads the company name and job title from the page the user is looking at.
 */

// The job on the current page: company, title and place, so "I submitted
// this" records the real company (company replies are matched by it).
// Read from the page's own job data (schema.org JobPosting, which most
// career sites include), Handshake's or LinkedIn's job page, else the
// page title. Page text is data, never instructions. Loaded by the popup
// (on the user's click) and by applied-watch.js.
window.__jobInfo = function jobInfo() {
  // Tidies up a text and limits its length
  const clean = value =>
    String(value ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);
  // The text of one element on the page
  const textOf = selector => clean(document.querySelector(selector)?.textContent);

  // 1. JSON-LD JobPosting, possibly inside a list or @graph
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    let data;
    try {
      data = JSON.parse(script.textContent);
    } catch {
      continue;
    }
    const items = [data, ...(Array.isArray(data) ? data : []), ...(data?.["@graph"] ?? [])];
    const job = items.find(item => item && /JobPosting/.test([].concat(item["@type"]).join(" ")));
    if (!job) continue;
    const org = [].concat(job.hiringOrganization)[0];
    const place = [].concat(job.jobLocation)[0]?.address;
    return {
      company: clean(typeof org === "string" ? org : org?.name),
      title: clean(job.title),
      location: clean([place?.addressLocality, place?.addressRegion].filter(Boolean).join(", "))
    };
  }

  // 2. Handshake: the job heading and the employer's link
  if (/(^|\.)joinhandshake\.com$/.test(location.hostname)) {
    const employer = [...document.querySelectorAll('a[href*="/e/"], a[href*="/employers/"]')]
      .map(a => clean(a.textContent))
      .find(t => t && t.length < 80);
    return { company: employer || "", title: textOf("h1"), location: "" };
  }

  // 3. LinkedIn: the job's heading and company in the job's top card
  // (beside a list too)
  if (/(^|\.)linkedin\.com$/.test(location.hostname)) {
    const first = selectors => selectors.map(textOf).find(Boolean) || "";
    return {
      company: first([
        ".job-details-jobs-unified-top-card__company-name",
        ".jobs-unified-top-card__company-name",
        '.jobs-search__job-details a[href*="/company/"]'
      ]),
      title: first([
        ".job-details-jobs-unified-top-card__job-title",
        ".jobs-unified-top-card__job-title",
        ".jobs-search__job-details h1",
        "main h1"
      ]),
      location: ""
    };
  }

  // 4. The page title ("Software Engineer Intern - Acme | Careers"), then
  // the site's own name
  const site =
    clean(document.querySelector('meta[property="og:site_name"]')?.content) ||
    location.hostname.replace(/^(?:www|jobs|careers?|apply)\./, "").split(".")[0];
  const company = site ? site.charAt(0).toUpperCase() + site.slice(1) : "";
  const full =
    clean(document.querySelector('meta[property="og:title"]')?.content) ||
    textOf("h1") ||
    clean(document.title);
  // "Backend Engineer | Globex" -> "Backend Engineer"
  const escaped = company.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const title = company
    ? full.replace(new RegExp(`\\s*[|\\-–—:]\\s*${escaped}\\b.*$`, "i"), "") || full
    : full;
  return { company, title, location: "" };
};
