import { readFile } from "node:fs/promises";
import { loadProfile } from "../auto_apply/profile.js";
import { matchJob, type Match, type MatchContext } from "./matchScore.js";
import { skillsIn } from "./skills.js";
import { loadLearning, adjustFor, type Learned } from "./learning.js";

// One score for a job, used by Today and by the daily run: the match
// score (src/filters/matchScore.ts) moved by what the app learned
// from the user's choices (src/filters/learning.ts).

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

export type RankContext = MatchContext & { learned: Learned[] };

export async function rankContext(): Promise<RankContext> {
  const profile = await loadProfile();
  return {
    resumeText: await readFile("resume.txt", "utf8").catch(() => ""),
    preferredLocations: profile.applicationInfo.dailyRun?.preferredLocations ?? ["Chicago", "Remote"],
    relocation: profile.preferences?.relocation === true,
    learned: await loadLearning()
  };
}

export function rankJob(row: JobRow, context: RankContext): Match {
  const match = matchJob({
    title: row.title,
    locations: Array.isArray(row.locations) ? row.locations : [],
    isNew: row.is_new === true,
    // The AI analysis when there is one, else skills the description names
    requiredSkills: Array.isArray(row.required_skills) && row.required_skills.length
      ? row.required_skills
      : row.description ? skillsIn(row.description) : null
  }, context);
  const learned = adjustFor({ company: row.company_name, title: row.title }, context.learned);
  return {
    score: Math.max(0, Math.min(100, match.score + learned.points)),
    reasons: [...learned.reasons, ...match.reasons],
    newSkills: match.newSkills
  };
}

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

// The daily run's pick from scored jobs (best first within each
// group): every new job at or above minScore (at most 30, even beyond
// the limit), then older ones by score, with `share` of the limit
// kept for preferred places. Returns jobs in the order to prepare.
export function pickJobs<T extends { is_new: boolean; locations: string[] | null; score: number }>(
  jobs: T[],
  limit: number,
  options: { places: string[]; share: number; minScore: number }
): T[] {
  const good = jobs.filter(j => j.score >= options.minScore).sort((a, b) => b.score - a.score);
  const preferred = (j: T) => (j.locations ?? []).some(l =>
    options.places.some(p => p && l.toLowerCase().includes(p.toLowerCase())));

  const fresh = good.filter(j => j.is_new).slice(0, 30);
  const total = Math.min(Math.max(limit, fresh.length), 30);
  const older = good.filter(j => !j.is_new);

  const reserved = Math.round(limit * Math.min(1, Math.max(0, options.share)));
  const reservedLeft = Math.max(0, reserved - fresh.filter(preferred).length);
  const placed = older.filter(preferred).slice(0, reservedLeft);
  const rest = older.filter(j => !placed.includes(j));

  return [...fresh, ...placed, ...rest].slice(0, total);
}
