import type { Page } from "playwright";

import type { Profile } from "./profile.js";
import { extractQuestions, type Question } from "./extractQuestions.js";
import { fillGreenhouse, fillPersonalInformation, type StandardReport } from "./greenhouse.js";
import { verifyApplication } from "./verifyApplication.js";
import {
  leverApplyUrl, fillLever, refillLever, isLeverClosed,
  extractLeverQuestions, verifyLever, type VerifyReport
} from "./lever.js";

// What the shared pipeline needs from each platform. Everything
// else (answers, AI, mapping, review, submit) is shared.
export type Platform = {
  name: "greenhouse" | "lever";
  hosts: string[];
  // URL of the application form for a stored job URL
  applyUrl: (url: string) => string;
  // Tried when applyUrl leaves the platform (a company that sends its
  // job pages to its own site); null when there is none
  fallbackUrl?: (url: string) => string | null;
  // True when the job no longer accepts applications
  isClosed: (page: Page) => Promise<boolean>;
  // Resume, contact details and other profile fields
  fillStandard: (page: Page, profile: Profile) => Promise<StandardReport>;
  // Remaining questions with their options
  extractQuestions: (page: Page, standard: StandardReport) => Promise<Question[]>;
  // Re-applies profile fields after answers are filled
  refillStandard: (page: Page, profile: Profile, standard: StandardReport) => Promise<void>;
  // Required fields that are still empty
  verify: (page: Page) => Promise<VerifyReport>;
  // Employer-specific questions (checked for changes before submit)
  isCustomQuestion: (id: string) => boolean;
};

// Greenhouse's own embedded form for a job ("job_app"): served on
// Greenhouse even when the company sends its job pages to its own
// site (job-boards.greenhouse.io/relaypro/jobs/7968124 → relaypro.com)
export function greenhouseEmbedUrl(url: string): string | null {
  const m = /^https:\/\/(?:job-)?boards(\.eu)?\.greenhouse\.io\/([\w-]+)\/jobs\/(\d+)/i.exec(url);
  return m ? `https://job-boards${m[1] ?? ""}.greenhouse.io/embed/job_app?for=${m[2]}&token=${m[3]}` : null;
}

const greenhouse: Platform = {
  name: "greenhouse",
  hosts: [
    "boards.greenhouse.io",
    "job-boards.greenhouse.io",
    "boards.eu.greenhouse.io",
    "job-boards.eu.greenhouse.io"
  ],
  applyUrl: url => url,
  fallbackUrl: greenhouseEmbedUrl,
  isClosed: async page => new URL(page.url()).searchParams.get("error") === "true",
  fillStandard: fillGreenhouse,
  extractQuestions: (page, standard) =>
    extractQuestions(page, new Set(standard.failedDropdownIds)),
  refillStandard: fillPersonalInformation,
  verify: verifyApplication,
  isCustomQuestion: id => /^question_\d+$/.test(id)
};

const lever: Platform = {
  name: "lever",
  hosts: ["jobs.lever.co", "jobs.eu.lever.co"],
  applyUrl: leverApplyUrl,
  isClosed: isLeverClosed,
  fillStandard: fillLever,
  extractQuestions: page => extractLeverQuestions(page),
  refillStandard: refillLever,
  verify: verifyLever,
  isCustomQuestion: id => /^lever_cards_/.test(id)
};

const platforms = [greenhouse, lever];

// The platform for an application URL, or null if unsupported
export function platformFor(url: string): Platform | null {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;

  return platforms.find(p => p.hosts.includes(parsed.hostname)) ?? null;
}
