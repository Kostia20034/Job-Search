
import {
    getJobsWithoutAnalysis,
    saveJobAnalysis,
    markAnalysisFailed
} from "../database/jobRepository.js";

import {
    summarizeJob,
    parseJobAnalysis,
} from "./geminiService.js";

export async function analyzeExistingJobs(): Promise<void> {
    const jobs = await getJobsWithoutAnalysis();

    console.log(`Found ${jobs.length} jobs without AI analysis`);

    for (const job of jobs) {
        try {
            const json = await summarizeJob(
                job.description,
                job.title,
                job.company_name
            );

            const result = parseJobAnalysis(json);

            // The original description is already stored.
            // Save only the AI analysis.
            const { description: _description, ...analysis } = result;

            await saveJobAnalysis(job.id, analysis);

            console.log(`Saved AI analysis for job ${job.id}`);

        } catch (error) {
            const message = error instanceof Error
                ? error.message
                : String(error);

            console.error(`Failed analysis ${job.id}: ${message}`);

            if (/429|quota|rate.limit/i.test(message)) {
                break;
            }

            await markAnalysisFailed(job.id);
        }
    }
}
