import { pool } from "../database/connection.js";

// What the app learned from the user's choices: words in job titles
// and companies the user keeps skipping (or keeps choosing). It moves
// a job's match score up or down, with a plain reason. The user sees
// the list in Settings and can forget any line.
//
// Choices: Apply / Skip on Today (job_choices), jobs skipped before
// that table existed, and applications the user sent themselves
// (auto-sent ones are the app's choice, not the user's).

export type Learned = {
  key: string;          // "word:qa" or "company:acme corp"
  text: string;         // plain words for the UI and the job card
  points: number;       // added to the match score
  skips: number;
  applies: number;
};

// Words that say nothing about the kind of job
const COMMON = new Set([
  "intern", "interns", "internship", "internships", "engineer", "engineering", "software", "developer", "development",
  "summer", "fall", "spring", "winter", "new", "grad", "graduate", "graduates", "early", "career", "careers",
  "university", "entry", "level", "junior", "jr", "associate", "program", "team", "position", "role", "the", "and",
  "of", "for", "to", "in", "a", "an", "at", "with", "on", "co", "op", "coop", "us", "usa", "remote", "hybrid", "i", "ii",
  "iii", "1", "2", "student", "students", "campus", "full", "time", "part", "year", "months", "month", "start",
  "tech", "technology", "technical", "conversion", "internal", "general", "opportunity", "opportunities",
  // From page titles ("Easy apply - ...", "New Application | ...")
  "apply", "application", "applications", "easy"
]);

export function titleWords(title: string): string[] {
  const words = title.toLowerCase().match(/[a-z][a-z+#.]*[a-z+#]|[a-z]{2,}/g) ?? [];
  return [...new Set(words.filter(w => w.length >= 2 && !COMMON.has(w) && !/^20\d\d$/.test(w)))];
}

const companyKey = (name: string) => name.trim().toLowerCase();

// Counts to lessons. Kept small and predictable: a word needs at
// least 3 skips (and 3x more skips than applies) to lower a job, and
// at least 3 applies (2x more than skips) to raise one.
export type ReplyOutcome = { company: string; title: string; good: boolean };

export function learnFrom(
  choices: { choice: "apply" | "skip"; company: string; title: string }[],
  forgotten: string[] = [],
  replies: ReplyOutcome[] = []
): Learned[] {
  const words = new Map<string, { skips: number; applies: number }>();
  const companies = new Map<string, { name: string; skips: number; applies: number }>();

  for (const c of choices) {
    for (const word of titleWords(c.title)) {
      const n = words.get(word) ?? { skips: 0, applies: 0 };
      if (c.choice === "skip") n.skips++; else n.applies++;
      words.set(word, n);
    }
    const key = companyKey(c.company);
    const n = companies.get(key) ?? { name: c.company.trim(), skips: 0, applies: 0 };
    if (c.choice === "skip") n.skips++; else n.applies++;
    companies.set(key, n);
  }

  const learned: Learned[] = [];
  for (const [word, n] of words) {
    if (n.skips >= 3 && n.skips >= 3 * n.applies) {
      learned.push({ key: `word:${word}`, text: `You skip "${word}" jobs`, points: -10, ...n });
    } else if (n.applies >= 3 && n.applies >= 2 * n.skips) {
      learned.push({ key: `word:${word}`, text: `You choose "${word}" jobs`, points: 5, ...n });
    }
  }
  for (const [key, n] of companies) {
    if (n.skips >= 2 && n.applies === 0) {
      learned.push({ key: `company:${key}`, text: `You skip ${n.name}`, points: -15, skips: n.skips, applies: n.applies });
    }
  }

  // Company answers: kinds of jobs that got a next step, test,
  // interview or offer (2+) move up; ones with only rejections (4+)
  // move down a little. skips/applies here count rejections/good ones.
  const answered = new Map<string, { good: number; rejected: number }>();
  for (const r of replies) {
    for (const word of titleWords(r.title)) {
      const n = answered.get(word) ?? { good: 0, rejected: 0 };
      if (r.good) n.good++; else n.rejected++;
      answered.set(word, n);
    }
  }
  for (const [word, n] of answered) {
    if (n.good >= 2) {
      learned.push({ key: `reply:${word}`, text: `"${word}" jobs got you answers`, points: 5, skips: n.rejected, applies: n.good });
    } else if (n.rejected >= 4 && n.good === 0) {
      learned.push({ key: `reply:${word}`, text: `"${word}" jobs only got rejections`, points: -5, skips: n.rejected, applies: 0 });
    }
  }

  return learned
    .filter(l => !forgotten.includes(l.key))
    .sort((a, b) => a.points - b.points || b.skips + b.applies - (a.skips + a.applies));
}

// Points for one job (at most -25 / +10) and the reasons
export function adjustFor(job: { company: string; title: string }, learned: Learned[]): { points: number; reasons: string[] } {
  const words = new Set(titleWords(job.title));
  const hits = learned.filter(l =>
    l.key === `company:${companyKey(job.company)}` ||
    (l.key.startsWith("word:") && words.has(l.key.slice(5))) ||
    (l.key.startsWith("reply:") && words.has(l.key.slice(6))));
  const sum = hits.reduce((total, l) => total + l.points, 0);
  return { points: Math.max(-25, Math.min(10, sum)), reasons: hits.map(l => l.text) };
}

async function forgottenKeys(): Promise<string[]> {
  const row = (await pool.query(`SELECT value FROM settings WHERE name = 'learning'`).catch(() => ({ rows: [] }))).rows[0];
  return Array.isArray(row?.value?.forgotten) ? row.value.forgotten.map(String) : [];
}

export async function loadLearning(): Promise<Learned[]> {
  const result = await pool.query(`
    SELECT choice, company_name AS company, title FROM job_choices WHERE choice IN ('apply', 'skip')
    UNION ALL
    -- Skips from before job_choices existed
    SELECT 'skip', a.company_name, a.title FROM applications a
    WHERE COALESCE((a.form_data->>'skipped')::boolean, false)
      AND NOT EXISTS (SELECT 1 FROM job_choices c WHERE c.job_id = a.job_id)
    UNION ALL
    -- Sent by the user (not by auto-send), when not already a choice
    SELECT 'apply', a.company_name, a.title FROM applications a
    WHERE a.status = 'submitted' AND COALESCE(a.form_data->'approval'->>'via', '') <> 'auto'
      AND NOT EXISTS (SELECT 1 FROM job_choices c WHERE c.job_id = a.job_id)
  `).catch(error => {
    // Table not created yet (setup not run again): nothing learned
    console.error("Learning unavailable:", error.message);
    return { rows: [] };
  });
  const replies = await pool.query(`
    SELECT company_name AS company, title, outcome IN ('next_step', 'assessment', 'interview', 'offer') AS good
    FROM submissions WHERE outcome IN ('next_step', 'assessment', 'interview', 'offer', 'rejected')
  `).catch(() => ({ rows: [] }));
  return learnFrom(result.rows, await forgottenKeys(), replies.rows);
}

export async function forgetLesson(key: string): Promise<Learned[]> {
  const forgotten = [...new Set([...(await forgottenKeys()), String(key).slice(0, 200)])].slice(-500);
  await pool.query(`
    INSERT INTO settings (name, value) VALUES ('learning', $1::jsonb)
    ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
  `, [JSON.stringify({ forgotten })]);
  return loadLearning();
}

// Apply / Later / Not for me on Today; the latest choice for a job wins
export async function recordChoice(jobId: number, choice: "apply" | "later" | "skip"): Promise<boolean> {
  const result = await pool.query(`
    INSERT INTO job_choices (job_id, choice, company_name, title)
    SELECT id::text, $2, company_name, title FROM jobs WHERE id = $1
    ON CONFLICT (job_id) DO UPDATE SET choice = EXCLUDED.choice, created_at = NOW()
  `, [jobId, choice]);
  return result.rowCount === 1;
}
