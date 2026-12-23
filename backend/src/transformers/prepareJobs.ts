/*
 * Tidying up downloaded jobs
 *
 * In plain words: turns the raw entries of the public job list into the form the database expects,
 * and drops broken ones.
 */

import { isJob } from "../filters/jobFilter.js";

import type { StoredJob, SourceFeed } from "../models/StoredJob.js";

// The list gives dates as seconds since 1970; this makes a normal date
function toDate(value: unknown): Date | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }

  const date = new Date(value * 1000);

  return Number.isNaN(date.getTime()) ? null : date;
}

// Keeps the valid entries and renames their fields to ours
export function prepareJobs(
  // The entries as downloaded from GitHub
  rawJobs: unknown[],
  sourceFeed: SourceFeed
): StoredJob[] {
  return rawJobs
    .filter(isJob)
    .filter(job => job.id.trim() !== "")
    .map(job => {
      const raw = job as unknown as Record<string, unknown>;

      const locations = Array.isArray(raw.locations)
        ? raw.locations.filter((location): location is string => typeof location === "string")
        : [];
      // The names the database uses
      return {
        sourceFeed,
        externalId: job.id,
        companyName: job.company_name,
        title: job.title,
        category: typeof raw.category === "string" ? raw.category : null,
        locations,
        applicationUrl: job.url,
        active: job.active,
        isVisible: job.is_visible,
        postedAt: toDate(raw.date_posted),
        sourceUpdatedAt: toDate(raw.date_updated),
        rawData: job
      };
    });
}
