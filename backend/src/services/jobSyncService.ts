
import { fetchJobs } from "../fetchers/githubFetcher.js";
import { JOB_SOURCES } from "../config/sources.js";
import { prepareJobs } from "../transformers/prepareJobs.js";
import { saveJobs, deleteJob,deleteInactiveJobs } from "../database/jobRepository.js";
import { isUSJob } from "../filters/locationFilter.js";
import { enrichJobs } from "./jobDescriptionService.js";
import { analyzeExistingJobs } from "./jobAnalysisService.js";

import type { SourceFeed } from "../models/StoredJob.js";

export async function syncJobs(): Promise<void> {
    let successfulFeeds = 0;

    const sources = Object.entries(JOB_SOURCES) as [SourceFeed, string][];

    for (const [sourceFeed, url] of sources) {
        try {
            const rawJobs = await fetchJobs(url);
            const jobs = prepareJobs(rawJobs, sourceFeed);

            const activeJobs = jobs.filter(
                job => job.active && job.isVisible && isUSJob(job.locations)
            );

            const jobsToDelete = jobs.filter(
                job => !job.active || !job.isVisible || !isUSJob(job.locations)
            );

            await saveJobs(activeJobs);

            for (const job of jobsToDelete) {
                await deleteJob(job.sourceFeed, job.externalId);
            }

            successfulFeeds++;
            console.log(`${sourceFeed}: ${activeJobs.length} active US jobs`);
            await deleteInactiveJobs();

        } catch (error) {
            console.error(`Failed to sync ${sourceFeed}:`, error);
        }
    }

    // Fetch missing descriptions after a successful database sync
    //     if (successfulFeeds > 0) {
    //     await enrichJobs();
    //     await analyzeExistingJobs();
    // }
}

