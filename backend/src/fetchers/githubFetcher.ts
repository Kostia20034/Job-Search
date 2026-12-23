/*
 * Downloading the job lists
 *
 * In plain words: downloads a public list of jobs and checks that it really is a list.
 */

// All entries of the list, not checked yet
export async function fetchJobs(url: string): Promise<unknown[]> {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`HTTP Error: ${response.status}`);
  }

  const data: unknown = await response.json();

  if (!Array.isArray(data)) {
    throw new Error("Invalid JSON format: expected an array");
  }

  return data;
}
