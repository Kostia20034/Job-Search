import { readFile } from "node:fs/promises";
import { matchJob, type Match } from "./matchScore.js";
import { skillsIn } from "./skills.js";

// One score for a job, used by Today and by the daily run: the match
// score (src/filters/matchScore.ts).

export type MatchContext = { resumeText: string };

export type JobRow = {
  id: number | string;
  company_name: string;
  title: string;
  application_url: string;
  locations: string[] | null;
  is_new: boolean;
  required_skills: unknown;
  description: string | null;
};

export async function rankContext(): Promise<MatchContext> {
  return { resumeText: await readFile("resume.txt", "utf8").catch(() => "") };
}

export function rankJob(row: JobRow, context: MatchContext): Match {
  // The AI analysis when there is one, else skills the description names
  return matchJob(
    Array.isArray(row.required_skills) && row.required_skills.length
      ? row.required_skills
      : row.description ? skillsIn(row.description) : null,
    context.resumeText
  );
}

// Best score first, jobs with unknown skills last
export const byScore = (a: { score: number | null }, b: { score: number | null }) => (b.score ?? -1) - (a.score ?? -1);

// The same job listed twice (other link or Workday site) counts once;
// the same title in other cities is a different job
export function dropTwins<T extends JobRow>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter(r => {
    const key = `${r.company_name}|${r.title}|${[...(r.locations ?? [])].sort().join(",")}`.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// The daily run's pick from scored jobs: every new job at or above
// minScore (at most 30, even beyond the limit), then older ones by
// score. A job whose skills are not known is picked only without a
// minimum. Returns jobs in the order to prepare.
export function pickJobs<T extends { is_new: boolean; score: number | null }>(
  jobs: T[],
  limit: number,
  options: { minScore: number }
): T[] {
  const good = jobs.filter(j => options.minScore <= 0 || (j.score !== null && j.score >= options.minScore)).sort(byScore);
  const fresh = good.filter(j => j.is_new).slice(0, 30);
  const total = Math.min(Math.max(limit, fresh.length), 30);
  return [...fresh, ...good.filter(j => !j.is_new)].slice(0, total);
}
