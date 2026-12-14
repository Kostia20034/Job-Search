import { readFile } from "node:fs/promises";
import os from "node:os";
import { pool } from "../database/connection.js";
import { loadProfile } from "../auto_apply/profile.js";
import { installedVersion } from "./appVersion.js";

// "Report a problem" (Settings): one text file the user attaches to a
// GitHub issue. App version, system, counts, the most frequent missed
// fields (labels only) and the end of the log, with personal details
// removed: emails, phone numbers, the user's name and street, keys and
// tokens, and the query part of links.

const LOG_LINES = 300;

export function scrub(text: string, words: string[]): string {
  let out = text
    .split(os.homedir()).join("~")
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]")
    .replace(/(\?|#)[^\s"')]+/g, "$1[removed]")
    .replace(/\b(token|key|secret|password|code)(["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1$2[removed]")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[long id]")
    .replace(/(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g, "[phone]");
  for (const word of words) {
    if (word.trim().length < 3) continue;
    out = out.replace(new RegExp(word.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "[you]");
  }
  return out;
}

export async function problemReport(): Promise<string> {
  const profile = await loadProfile().catch(() => null);
  const words = profile
    ? [profile.personal?.firstName, profile.personal?.lastName, profile.address?.street, profile.personal?.phone].filter((w): w is string => Boolean(w))
    : [];
  words.push(os.userInfo().username);

  const counts = (await pool.query(`SELECT status, count(*)::int AS n FROM applications GROUP BY status ORDER BY status`).catch(() => ({ rows: [] }))).rows
    .map(r => `${r.status}: ${r.n}`).join(", ");
  const issues = (await pool.query(`
    SELECT platform, label, type, reason, count FROM field_issues
    WHERE last_seen > NOW() - INTERVAL '14 days' ORDER BY count DESC LIMIT 15
  `).catch(() => ({ rows: [] }))).rows
    .map(r => `- ${r.platform} | ${r.label} | ${r.type ?? ""} | ${r.reason} | ${r.count}x`).join("\n");
  const log = (await readFile("logs/bot.log", "utf8").catch(() => "")).split(/\r?\n/).slice(-LOG_LINES).join("\n");

  // The version is added after scrubbing (a commit id looks like a key)
  return [
    "CS Basher problem report",
    `Made: ${new Date().toISOString()}`,
    `Version: ${installedVersion() ?? "unknown (downloaded ZIP, never updated)"}`
  ].join("\n") + "\n" + scrub([
    `System: ${os.type()} ${os.release()} (${os.arch()}), Node ${process.version}`,
    `Applications: ${counts || "none"}`,
    "",
    "Most frequent missed fields (last 14 days; labels only):",
    issues || "- none",
    "",
    `Last ${LOG_LINES} log lines (personal details removed):`,
    log || "(no log)"
  ].join("\n"), words);
}
