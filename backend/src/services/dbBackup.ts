/*
 * Daily backup
 *
 * In plain words: makes a copy of the whole database once a day and keeps the last 14.
 */

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, unlink } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

// Daily copy of the whole database (jobs, applications, submissions,
// replies) in backups/db/, newest 14 kept. backups/ is outside git.
// Restore one with:
//   pg_restore --clean --if-exists -d <database> backups/db/<file>.dump

const run = promisify(execFile);

const FOLDER = path.join("backups", "db");
const KEEP = 14;

// PG_DUMP in .env (the Mac installer sets it), else the newest
// PostgreSQL install on Windows
export function pgDump(): string {
  if (process.env.PG_DUMP) return process.env.PG_DUMP;
  for (const version of [20, 19, 18, 17, 16, 15]) {
    const file = `C:\\Program Files\\PostgreSQL\\${version}\\bin\\pg_dump.exe`;
    if (existsSync(file)) return file;
  }
  return "pg_dump";
}

// Today's date as 2026-12-23, used in the file name
const today = () => new Date().toLocaleDateString("en-CA");

// Makes today's backup unless it exists; returns its file name
export async function backupDatabase(): Promise<string | null> {
  await mkdir(FOLDER, { recursive: true });
  const file = path.join(FOLDER, `jobhunter-${today()}.dump`);
  if (existsSync(file)) return null;

  // The password goes in the environment, not the command line
  const url = new URL(process.env.DATABASE_URL ?? "");
  await run(pgDump(), ["--format=custom", "--file", file], {
    timeout: 10 * 60 * 1000,
    windowsHide: true,
    env: {
      ...process.env,
      PGHOST: url.hostname,
      PGPORT: url.port || "5432",
      PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password),
      PGDATABASE: url.pathname.slice(1)
    }
  });

  const old = (await readdir(FOLDER))
    .filter(f => /^jobhunter-.*\.dump$/.test(f))
    .sort()
    .reverse()
    .slice(KEEP);
  for (const f of old) await unlink(path.join(FOLDER, f));

  return file;
}

// At start and every 6 hours: today's backup if it is missing
export function scheduleBackups(onError: (message: string) => void) {
  const check = () =>
    backupDatabase()
      .then(file => {
        if (file) console.log(`Database backup: ${file}`);
      })
      .catch(error => {
        const message = error instanceof Error ? error.message : String(error);
        console.error("Database backup failed:", message);
        onError(message);
      });
  setTimeout(check, 60_000);
  setInterval(check, 6 * 60 * 60 * 1000);
}
