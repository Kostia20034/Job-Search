
import { fetchGreenhouse } from "./greenhouseFetcher.js";
import { fetchAshby } from "./ashbyFetcher.js";
import { fetchLever } from "./leverFetcher.js";
import { fetchWorkday } from "./workdayFetcher.js";
import { fetchSmartRecruiters } from "./smartRecruitersFetcher.js";
import { fetchJobPage } from "./pageFetcher.js";

// Sites with a public job API; any other page is read from its HTML
export function hasJobApi(url: string): boolean {
    const host = new URL(url).hostname.toLowerCase();
    return /^(?:boards|job-boards|job-boards\.eu)\.greenhouse\.io$|^jobs\.ashbyhq\.com$|^jobs(?:\.eu)?\.lever\.co$|\.myworkday(?:jobs|site)\.com$|^jobs\.smartrecruiters\.com$/.test(host);
}

export async function fetchJobDescription(url: string): Promise<string> {
    const parsedUrl = new URL(url);
    const hostname = parsedUrl.hostname.toLowerCase();

    if (parsedUrl.protocol !== "https:") {
        throw new Error("Unsupported protocol");
    }

    let fetcher: ((url: URL) => Promise<string>) | null = null;

    if ([
        "boards.greenhouse.io",
        "job-boards.greenhouse.io",
        "job-boards.eu.greenhouse.io"
    ].includes(hostname)) {

        fetcher = fetchGreenhouse;

    } else if (hostname === "jobs.ashbyhq.com") {

        fetcher = fetchAshby;

    } else if (
        hostname === "jobs.lever.co" ||
        hostname === "jobs.eu.lever.co"
    ) {

        fetcher = fetchLever;

    } else if (
        hostname.endsWith(".myworkdayjobs.com") ||
        hostname.endsWith(".myworkdaysite.com")
    ) {

        fetcher = fetchWorkday;

    } else if (hostname === "jobs.smartrecruiters.com") {

        fetcher = fetchSmartRecruiters;

    } else {

        // Any other site: the posting block in the page, when it has one
        fetcher = fetchJobPage;
    }

    const description = await fetcher(parsedUrl);

    if (!description.trim()) {
        throw new Error("Empty job description");
    }

    return description;
}





