
import {
    isJob,
    calculatePriority
} from "../filters/jobFilter.js";

import type {
    StoredJob,
    SourceFeed
} from "../models/StoredJob.js";

function toDate(value: unknown): Date | null {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        return null;
    }

    const date = new Date(value * 1000);

    return Number.isNaN(date.getTime()) ? null : date;
}

export function prepareJobs(
    // raw json from the github
    rawJobs: unknown[],
    sourceFeed: SourceFeed
): StoredJob[] {

    return rawJobs
        .filter(isJob)
        .filter(job => job.id.trim() !== "")
        .map(job => {

            const raw = job as unknown as Record<string, unknown>;

            const locations = Array.isArray(raw.locations)
                ? raw.locations.filter(
                    (location): location is string =>
                        typeof location === "string"
                )
                : [];
                // preparing for db 
            return {
                sourceFeed,
                externalId: job.id,
                companyName: job.company_name,
                title: job.title,
                category: typeof raw.category === "string"
                    ? raw.category
                    : null,
                locations,
                applicationUrl: job.url,
                active: job.active,
                isVisible: job.is_visible,
                priority: calculatePriority(job.title),
                postedAt: toDate(raw.date_posted),
                sourceUpdatedAt: toDate(raw.date_updated),
                rawData: job
            };
        });
}
