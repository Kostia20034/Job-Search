import { pool } from "../database/connection.js";
import { skillsIn, LANGUAGES, TECH_GROUPS } from "../filters/skills.js";

// What companies ask for: share of recent job postings (with a
// description) that mention each skill. Only the postings count, never
// the user's resume or choices, so everyone with the same job feed
// sees the same numbers.

export type SkillTrend = { skill: string; jobs: number; percent: number };
export type TechGroup = { group: string; skills: SkillTrend[] };

// Technologies only (no programming languages), the most asked-for ones
// of each group
export async function skillTrends(perGroup = 8): Promise<{ postings: number; groups: TechGroup[] }> {
  const rows = (await pool.query(`
    SELECT description FROM jobs
    WHERE length(description) > 200 AND last_seen_at > NOW() - INTERVAL '90 days'
  `)).rows as { description: string }[];

  const counts = new Map<string, number>();
  for (const { description } of rows) {
    for (const skill of skillsIn(description)) {
      if (!LANGUAGES.has(skill)) counts.set(skill, (counts.get(skill) ?? 0) + 1);
    }
  }
  const trend = (skill: string): SkillTrend => {
    const jobs = counts.get(skill) ?? 0;
    return { skill, jobs, percent: Math.round((100 * jobs) / Math.max(rows.length, 1)) };
  };
  const groups = Object.entries(TECH_GROUPS).map(([group, names]) => ({
    group,
    skills: names.map(trend).filter(t => t.jobs > 0)
      .sort((a, b) => b.jobs - a.jobs || a.skill.localeCompare(b.skill)).slice(0, perGroup)
  })).filter(g => g.skills.length);
  return { postings: rows.length, groups };
}
