import {
    getJobsWithoutDescription,
    updateJobDescription,
    saveBrowserResult,
    markDescriptionFailed

} from "../database/jobRepository.js";

import { fetchJobDescription } from "../fetchers/jobDescriptionFetcher.js";

import {
    startBrowser,
    readJobPage,
    stopBrowser
} from "./playwrightService.js";

import {
    summarizeJob,
    parseJobAnalysis
} from "./geminiService.js";

export async function enrichJobs(): Promise<void> {
    const jobs = await getJobsWithoutDescription();

    console.log(`Found ${jobs.length} jobs without descriptions`);

    let browserStarted = false;

    try {
        for (const job of jobs) {
            try {
                // 1. Try our existing API fetchers
                let description: string | null = null;

                try {
                    description = await fetchJobDescription(
                        job.application_url
                    );
                } catch (error) {
                    const message = error instanceof Error
                        ? error.message
                        : String(error);

                    // Respect blocked and rate-limited API access
                    if (/403|429/.test(message)) {
                        throw error;
                    }

                    console.log(`API unavailable for job ${job.id}`);
                }

                if (description?.trim()) {
                    await updateJobDescription(
                        job.id,
                        description
                    );

                    console.log(`Saved API description: ${job.id}`);
                    continue;
                }

                // 2. Otherwise use Playwright
                if (!browserStarted) {
                    await startBrowser();
                    browserStarted = true;
                }

                const pageText = await readJobPage(
                    job.application_url
                );

                // 3. Gemini extracts description AND analysis
                const json = await summarizeJob(
                    pageText.slice(0, 40000),
                    job.title,
                    job.company_name
                );

                const result = parseJobAnalysis(json);

                if (result.description.trim().length < 200) {
                    throw new Error("Description is too short");
                }

                const { description: cleanedDescription, ...analysis } = result;

                // 4. Save both
                await saveBrowserResult(
                    job.id,
                    cleanedDescription.trim(),
                    pageText,
                    analysis
                );

                console.log(`Saved browser description and AI analysis: ${job.id}`);

            } catch (error) {
                const message = error instanceof Error
                    ? error.message
                    : String(error);

                console.error(`Failed job ${job.id}: ${message}`);

                if (/429|quota|rate.limit/i.test(message)) {
                    break;
                }

                await markDescriptionFailed(job.id);
            }
        }
    } finally {
        if (browserStarted) {
            await stopBrowser();
        }
    }
}

