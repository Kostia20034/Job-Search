// How well a job fits the user: the share of the job's skills that are on
// the resume, 0-100. Nothing else counts (not the title, the place or the
// date). No AI.

export type Match = {
  // null: the job's skills are not known (no description, or it names none)
  score: number | null;
  reasons: string[];
  // Skills the job asks for that are not on the resume
  newSkills: string[];
};

// A job that names only one or two skills counts as naming this many, so
// "Git" alone is not a 100% match
const FEWEST_SKILLS = 3;

// The skill is named in the resume ("Node.js", "C++", "PostgreSQL")
export function onResume(skill: string, resumeText: string): boolean {
  const name = skill.trim().toLowerCase();
  if (name.length < 1 || name.length > 40) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^a-z0-9+#])${escaped}(?![a-z0-9+#])`, "i").test(resumeText);
}

export function matchJob(skills: string[] | null, resumeText: string): Match {
  // Skill names only: the AI analysis sometimes lists phrases
  // ("Scalable backend systems design, testing, and implementation")
  const required = (skills ?? [])
    .filter(s => typeof s === "string" && s.trim() && s.length <= 25 && !/[,;]| or | and /.test(s))
    .slice(0, 20);
  if (!required.length) return { score: null, reasons: [], newSkills: [] };

  const have = required.filter(s => onResume(s, resumeText));
  return {
    score: Math.round(100 * have.length / Math.max(required.length, FEWEST_SKILLS)),
    reasons: have.length
      ? [`You have ${have.length} of ${required.length} skills: ${have.slice(0, 5).join(", ")}${have.length > 5 ? ` +${have.length - 5}` : ""}`]
      : [],
    newSkills: required.filter(s => !have.includes(s))
  };
}
