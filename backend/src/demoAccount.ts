// The Demo account: a second copy of the app for a made-up person
// (Alex Rivera), started by the bot when the user switches to it
// (src/services/demoAccountRunner.ts). It has its own database
// (<name>_demo, with the real job list copied in), its own folder
// outside the repository (~/.ai-job-hunter/demo: profile, answers,
// resume, documents), port 4318, and no Telegram, Gmail or backups.
// It never submits (src/config/account.ts guards) and test mode is
// always on. It ends with the bot that started it.

import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { copyFile, mkdir, readFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import dotenv from "dotenv";
import pg from "pg";

const BACKEND = fileURLToPath(new URL("..", import.meta.url));
const SAMPLE = path.join(BACKEND, "demo");
export const DEMO_HOME = path.join(os.homedir(), ".ai-job-hunter", "demo");
export const DEMO_PORT = 4318;

dotenv.config({ path: path.join(BACKEND, ".env"), quiet: true } as any);

export function demoDatabaseUrl(realUrl: string): string {
  const url = new URL(realUrl);
  url.pathname = `/${decodeURIComponent(url.pathname.slice(1))}_demo`;
  return url.toString();
}

// Database and tables, then the real job list (only read from the real
// database; applications, answers and replies are never copied)
async function prepareDatabase(realUrl: string, demoUrl: string) {
  const name = decodeURIComponent(new URL(demoUrl).pathname.slice(1));
  const admin = new URL(realUrl);
  admin.pathname = "/postgres";
  const server = new pg.Client({ connectionString: admin.toString() });
  await server.connect();
  try {
    const exists = await server.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
    if (!exists.rowCount) await server.query(`CREATE DATABASE ${server.escapeIdentifier(name)}`);
  } finally {
    await server.end();
  }

  const demo = new pg.Client({ connectionString: demoUrl });
  const real = new pg.Client({ connectionString: realUrl });
  await demo.connect();
  await real.connect();
  try {
    const sql = path.join(BACKEND, "sql");
    const first = ["schema.sql", "submissions.sql"];
    const rest = (await readdir(sql)).filter(f => f.endsWith(".sql") && !first.includes(f)).sort();
    for (const file of [...first, ...rest]) await demo.query(await readFile(path.join(sql, file), "utf8"));

    const { rows } = await real.query(`SELECT * FROM jobs WHERE last_seen_at > NOW() - INTERVAL '45 days'`);
    for (let i = 0; i < rows.length; i += 500) {
      await demo.query(
        `INSERT INTO jobs OVERRIDING SYSTEM VALUE SELECT * FROM json_populate_recordset(NULL::jobs, $1) ON CONFLICT DO NOTHING`,
        [JSON.stringify(rows.slice(i, i + 500))]
      );
    }
    // The real ids were copied: the next new job gets a free one
    await demo.query(`SELECT setval(pg_get_serial_sequence('jobs', 'id'), GREATEST((SELECT max(id) FROM jobs), 1))`);
    console.log(`Demo account: ${rows.length} jobs from the real list`);
  } finally {
    await demo.end();
    await real.end();
  }
}

// The made-up person's files, copied once from backend/demo/ so the
// sample files in the repository never change
async function prepareFolder() {
  await mkdir(path.join(DEMO_HOME, "logs"), { recursive: true });
  for (const file of ["profile.json", "answers.json", "resume.txt"]) {
    if (!existsSync(path.join(DEMO_HOME, file))) await copyFile(path.join(SAMPLE, file), path.join(DEMO_HOME, file));
  }
  const profile = JSON.parse(await readFile(path.join(DEMO_HOME, "profile.json"), "utf8"));
  const { makeDemoResumePdf } = await import("./services/demoResume.js");
  await makeDemoResumePdf(path.join(DEMO_HOME, "resume.txt"), path.resolve(DEMO_HOME, profile.documents.resume));
}

// Ends when the bot that started it ends
function followParent() {
  const parent = Number(process.env.JH_PARENT_PID);
  if (!parent) return;
  setInterval(() => {
    try { process.kill(parent, 0); } catch { process.exit(0); }
  }, 15_000).unref();
}

async function main() {
  const realUrl = process.env.DATABASE_URL;
  if (!realUrl) throw new Error("DATABASE_URL is missing from .env");
  const demoUrl = demoDatabaseUrl(realUrl);

  await prepareDatabase(realUrl, demoUrl);
  await prepareFolder();

  Object.assign(process.env, {
    JH_ACCOUNT: "demo",
    DATABASE_URL: demoUrl,
    EXTENSION_API_PORT: String(DEMO_PORT),
    DOCUMENTS_DIR: path.join(DEMO_HOME, "documents")
  });
  // No Telegram, no Gmail, no Claude fixes for the made-up person
  for (const key of Object.keys(process.env)) {
    if (/^(TELEGRAM_|GMAIL_|ADMIN_TELEGRAM_ID$|JH_LOOP$)/.test(key)) delete process.env[key];
  }
  process.chdir(DEMO_HOME);
  followParent();

  await import("./telegram/testBot.js");
}

main().catch(error => {
  console.error("Demo account failed to start:", error);
  process.exit(1);
});
