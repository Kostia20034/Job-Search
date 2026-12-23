/*
 * What a saved job looks like
 *
 * In plain words: the details the app keeps about every job.
 */

export type SourceFeed = "internships" | "newGrad";

// One job, as it is stored in the database
export interface StoredJob {
  sourceFeed: SourceFeed;
  externalId: string;
  companyName: string;
  title: string;
  category: string | null;
  locations: string[];
  applicationUrl: string;
  active: boolean;
  isVisible: boolean;
  postedAt: Date | null;
  sourceUpdatedAt: Date | null;
  rawData: unknown;
}
