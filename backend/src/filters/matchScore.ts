import { calculatePriority } from "./jobFilter.js";

// How well a job fits the user, 0-100, with reasons in plain words.
// No AI: the title, level, location, freshness, and the required
// skills from the job's analysis (when its description was read)
// compared with the resume text.

export type MatchInput = {
  title: string;
  locations: string[];
  isNew: boolean;
  requiredSkills: string[] | null;
};

export type MatchContext = {
  resumeText: string;
  preferredLocations: string[];
  relocation: boolean;
};

export type Match = {
  score: number;
  reasons: string[];
  // Required skills not on the resume (to learn or to mention)
  newSkills: string[];
};

const ROLE: [number, string][] = [
  [100, "Backend role"],
  [90, "Software engineering role"],
  [80, "Security engineering role"],
  [70, "Test automation role"],
  [60, "DevOps / data / AI role"]
];

const ENTRY = /\b(?:intern(?:ship)?|co-?op|new grad(?:uate)?|entry[- ]level|junior|jr\.?|graduate|early career|university|associate|(?:engineer|developer) (?:i|1))\b/i;

// The skill is named in the resume ("Node.js", "C++", "PostgreSQL")
export function onResume(skill: string, resumeText: string): boolean {
  const name = skill.trim().toLowerCase();
  if (name.length < 1 || name.length > 40) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^a-z0-9+#])${escaped}(?![a-z0-9+#])`, "i").test(resumeText);
}

export function matchJob(job: MatchInput, context: MatchContext): Match {
  const reasons: string[] = [];
  let score = 0;

  // Role: up to 40
  const priority = calculatePriority(job.title);
  const role = ROLE.find(([p]) => p === priority);
  score += Math.round(priority * 0.4);
  if (role) reasons.push(role[1]);

  // Level: up to 15
  if (ENTRY.test(job.title)) {
    score += 15;
    reasons.push("Entry level");
  } else {
    score += 8;
  }

  // Location: up to 15
  const place = job.locations.find(l =>
    context.preferredLocations.some(p => p && l.toLowerCase().includes(p.toLowerCase())));
  if (place) {
    score += 15;
    reasons.push(/remote/i.test(place) ? "Remote" : `In ${place.split(",")[0]}`);
  } else {
    score += context.relocation ? 8 : 4;
  }

  // Skills: up to 25 (12 when the description was not read)
  let newSkills: string[] = [];
  // Skill names only: the AI analysis sometimes lists phrases
  // ("Scalable backend systems design, testing, and implementation")
  const required = (job.requiredSkills ?? [])
    .filter(s => typeof s === "string" && s.trim() && s.length <= 25 && !/[,;]| or | and /.test(s))
    .slice(0, 20);
  if (required.length) {
    const have = required.filter(s => onResume(s, context.resumeText));
    newSkills = required.filter(s => !have.includes(s));
    score += Math.round(25 * have.length / required.length);
    if (have.length) reasons.push(`You have ${have.slice(0, 3).join(", ")}${have.length > 3 ? ` +${have.length - 3}` : ""}`);
  } else {
    score += 12;
  }

  // Fresh: up to 5
  if (job.isNew) {
    score += 5;
    reasons.push("Posted since yesterday");
  }

  return { score: Math.min(100, score), reasons, newSkills };
}
