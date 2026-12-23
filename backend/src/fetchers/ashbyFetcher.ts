/*
 * Job descriptions from Ashby
 *
 * In plain words: Ashby is a website companies use to publish jobs. This file downloads the
 * description of one job.
 */

// Ashby only gives a company's full job list, so the right job is searched in it
export async function fetchAshby(url: URL): Promise<string> {
  const parts = url.pathname.split("/").filter(Boolean);

  const company = parts[0];
  const jobId = parts[1];

  if (!company || !jobId) {
    throw new Error("Invalid Ashby URL");
  }

  const apiUrl = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(company)}`;

  const response = await fetch(apiUrl);

  if (!response.ok) {
    throw new Error(`Ashby error: ${response.status}`);
  }

  const data = (await response.json()) as {
    jobs?: Array<{
      jobUrl?: string;
      applyUrl?: string;
      descriptionPlain?: string;
    }>;
  };

  if (!Array.isArray(data.jobs)) {
    throw new Error("Invalid Ashby response");
  }

  const job = data.jobs.find(item => {
    const jobUrl = item.jobUrl ?? "";
    const applyUrl = item.applyUrl ?? "";

    return jobUrl.includes(`/${jobId}`) || applyUrl.includes(`/${jobId}`);
  });

  if (!job?.descriptionPlain) {
    throw new Error("Ashby description missing");
  }

  return job.descriptionPlain.trim();
}
