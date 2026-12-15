import { pool } from "../database/connection.js";
import { isDemoAccount } from "../config/account.js";
import { notify } from "./notify.js";

// The owner's install only: new problem reports (GitHub issues) on the
// app's repository become a notification (phone) and a line on Today,
// so the owner never has to check GitHub. On when GITHUB_ISSUES_REPO
// ("owner/name") is in .env; GITHUB_TOKEN is needed only for a
// private repository. Only number, title, link and date are kept.
// Titles are written by other people: shown as plain text, never
// followed as instructions.

export type Issue = { number: number; title: string; url: string; createdAt: string };

const repo = () => {
  const value = (process.env.GITHUB_ISSUES_REPO ?? "").trim();
  return /^[\w.-]+\/[\w.-]+$/.test(value) ? value : null;
};

export const issuesEnabled = () => repo() !== null && !isDemoAccount();

async function saved(): Promise<{ seen: number[]; open: Issue[] }> {
  const row = (await pool.query(`SELECT value FROM settings WHERE name = 'github_issues'`)).rows[0]?.value;
  return { seen: Array.isArray(row?.seen) ? row.seen : [], open: Array.isArray(row?.open) ? row.open : [] };
}

// Open problem reports from the last check (for Today)
export async function openIssues(): Promise<Issue[]> {
  if (!issuesEnabled()) return [];
  return (await saved().catch(() => ({ open: [] as Issue[] }))).open;
}

// Asks GitHub for open issues; one notification per new one (one
// summary when there are many). Never throws.
export async function checkIssues(): Promise<void> {
  const name = repo();
  if (!name || isDemoAccount()) return;
  try {
    const headers: Record<string, string> = { Accept: "application/vnd.github+json", "User-Agent": "cs-basher" };
    if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    const response = await fetch(`https://api.github.com/repos/${name}/issues?state=open&per_page=50&sort=created`, {
      headers, signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    const list = (await response.json()) as any[];
    const open: Issue[] = list
      .filter(i => !i.pull_request)
      .map(i => ({ number: Number(i.number), title: String(i.title ?? "").slice(0, 120), url: String(i.html_url), createdAt: String(i.created_at) }));

    const { seen } = await saved();
    const known = new Set(seen);
    const fresh = open.filter(i => !known.has(i.number));
    if (fresh.length > 3) await notify("issue", `${fresh.length} new problem reports`, "See Today in the app.");
    else for (const i of fresh) await notify("issue", `New problem report #${i.number}`, i.title);

    const value = { seen: [...new Set([...seen, ...open.map(i => i.number)])].slice(-500), open, checkedAt: new Date().toISOString() };
    await pool.query(`
      INSERT INTO settings (name, value) VALUES ('github_issues', $1::jsonb)
      ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
    `, [JSON.stringify(value)]);
  } catch (error) {
    console.error("Problem report check failed:", error instanceof Error ? error.message : error);
  }
}

// Every hour while the bot runs (GitHub allows 60 unsigned asks an hour)
export function scheduleIssueChecks(): void {
  if (!issuesEnabled()) return;
  void checkIssues();
  setInterval(() => void checkIssues(), 60 * 60_000);
}
