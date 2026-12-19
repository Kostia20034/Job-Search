
export type SourceFeed = "internships" | "newGrad";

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
