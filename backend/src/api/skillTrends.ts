import { pool } from "../database/connection.js";
import { skillsIn } from "../filters/skills.js";

// What companies ask for: share of recent job postings (with a
// description) that mention each skill. Only the postings count, never
// the user's resume or choices, so everyone with the same job feed
// sees the same numbers.

export type SkillTrend = { skill: string; jobs: number; percent: number };

export async function skillTrends(limit = 20): Promise<{ postings: number; skills: SkillTrend[] }> {
  const rows = (await pool.query(`
    SELECT description FROM jobs
    WHERE length(description) > 200 AND last_seen_at > NOW() - INTERVAL '90 days'
  `)).rows as { description: string }[];

  const counts = new Map<string, number>();
  for (const { description } of rows) {
    for (const skill of skillsIn(description)) counts.set(skill, (counts.get(skill) ?? 0) + 1);
  }
  const skills = [...counts]
    .map(([skill, jobs]) => ({ skill, jobs, percent: Math.round((100 * jobs) / Math.max(rows.length, 1)) }))
    .sort((a, b) => b.jobs - a.jobs || a.skill.localeCompare(b.skill))
    .slice(0, limit);
  return { postings: rows.length, skills };
}
