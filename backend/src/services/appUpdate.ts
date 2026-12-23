/*
 * The Update button
 *
 * In plain words: downloads the newest version of the app and installs it. The user's own files
 * (profile, answers, keys, resume) are never touched.
 */

import { exec } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { installedVersion, INSTALLED_VERSION_FILE } from "./appVersion.js";

// Settings → Update: gets the newest version from GitHub and installs it
// over this copy. Only the code changes: the download holds only files
// that are in git, and personal files are never in git (.gitignore), so
// .env, profile.json, answers.json, resume.txt, backups, logs and the
// database are never touched. They are also skipped by name, to be sure.
// A git clone is updated with git pull instead.

const REPO = "Kostia20034/Job-Search";
const BRANCH = "main";
const ROOT = path.resolve("..");
const run = promisify(exec);

// Paths (from the app folder) an update never writes
const KEEP = [
  "backend/.env",
  "backend/profile.json",
  "backend/answers.json",
  "backend/resume.txt",
  "backend/backups",
  "backend/logs",
  "backend/node_modules",
  "ui/node_modules",
  `backend/${INSTALLED_VERSION_FILE}`,
  ".git"
];

type UpdateState = { running: boolean; step: string; message: string; finishedAt: string | null };
// How the update is going, for the Settings screen
const state: UpdateState = { running: false, step: "", message: "", finishedAt: null };

// True for a developer's copy, which is updated with git
const isClone = () => existsSync(path.join(ROOT, ".git"));

// The newest published version
async function latestVersion(): Promise<string> {
  const response = await fetch(`https://api.github.com/repos/${REPO}/commits/${BRANCH}`, {
    headers: { accept: "application/vnd.github+json", "user-agent": "cs-basher-update" },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  return String((await response.json()).sha);
}

// A git clone: only commits on GitHub that this copy doesn't have count
// (a developer's copy may be ahead of GitHub)
async function cloneBehind(): Promise<boolean> {
  await run(`git fetch -q origin ${BRANCH}`, { cwd: ROOT, timeout: 60000 });
  const { stdout } = await run("git rev-list --count HEAD..FETCH_HEAD", { cwd: ROOT });
  return Number(stdout.trim()) > 0;
}

// Is there something newer? Shown in Settings.
export async function updateStatus() {
  const current = installedVersion();
  try {
    const latest = await latestVersion();
    const available = isClone() ? await cloneBehind() : current !== latest;
    return { ...state, current, latest, available, clone: isClone() };
  } catch (error) {
    return {
      ...state,
      current,
      latest: null,
      available: false,
      clone: isClone(),
      error: `Can't check for updates: ${error instanceof Error ? error.message : error}`
    };
  }
}

// Starts the update and returns at once; the Settings screen follows the progress
export async function startUpdate(restart: () => Promise<{ ok: boolean; message: string }>) {
  if (state.running) return { ok: false, message: "An update is already running." };
  if (isClone()) {
    const { stdout } = await run("git status --porcelain", { cwd: ROOT });
    if (stdout.trim())
      return {
        ok: false,
        message:
          "This copy has code changes that aren't committed (a developer copy). Update it with git yourself."
      };
  }
  Object.assign(state, { running: true, step: "Starting", message: "", finishedAt: null });
  void doUpdate(restart).catch(error =>
    finish(
      `❌ The update stopped: ${String(error instanceof Error ? error.message : error).slice(0, 300)}. Your profile, answers, keys and applications are untouched. If the app misbehaves after it restarts, run the installer again (it keeps your data).`
    )
  );
  return { ok: true, message: "Updating… this takes a few minutes." };
}

// Ends the update with a message for the user
function finish(message: string) {
  Object.assign(state, { running: false, step: "", message, finishedAt: new Date().toISOString() });
  console.log(`Update: ${message}`);
}

// Notes what the update is doing now
const step = (text: string) => {
  state.step = text;
  console.log(`Update: ${text}`);
};

// Copies the downloaded files over the app folder, skipping KEEP
export async function copyOver(from: string, to: string, relative = ""): Promise<number> {
  let copied = 0;
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const rel = relative ? `${relative}/${entry.name}` : entry.name;
    if (KEEP.some(k => rel === k || rel.startsWith(`${k}/`))) continue;
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) {
      await mkdir(target, { recursive: true });
      copied += await copyOver(source, target, rel);
    } else if (entry.isFile()) {
      await cp(source, target, { force: true });
      copied++;
    }
  }
  return copied;
}

// The update itself: download, copy, install, restart
async function doUpdate(restart: () => Promise<{ ok: boolean; message: string }>) {
  step("Checking the newest version");
  const latest = await latestVersion();

  if (isClone()) {
    step("Getting the new code (git pull)");
    await run(`git pull --ff-only origin ${BRANCH}`, { cwd: ROOT, timeout: 120000 });
  } else {
    step("Downloading");
    const temp = await mkdtemp(path.join(os.tmpdir(), "cs-basher-update-"));
    try {
      const response = await fetch(`https://codeload.github.com/${REPO}/tar.gz/${latest}`, {
        signal: AbortSignal.timeout(120000)
      });
      if (!response.ok) throw new Error(`download failed (${response.status})`);
      const archive = path.join(temp, "app.tar.gz");
      await writeFile(archive, Buffer.from(await response.arrayBuffer()));
      step("Unpacking");
      // Windows 10+ has tar.exe; macOS has tar
      const tar =
        process.platform === "win32"
          ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
          : "tar";
      await run(`"${tar}" -xzf app.tar.gz`, { cwd: temp, timeout: 120000 });
      const folder = (await readdir(temp, { withFileTypes: true })).find(e => e.isDirectory());
      if (!folder || !existsSync(path.join(temp, folder.name, "backend", "package.json")))
        throw new Error("the download doesn't look like the app");
      step("Installing the new files");
      await copyOver(path.join(temp, folder.name), ROOT);
    } finally {
      await rm(temp, { recursive: true, force: true }).catch(() => {});
    }
  }

  step("Installing libraries");
  await run("npm install --no-audit --no-fund", { cwd: path.resolve("."), timeout: 600000 });
  step("Updating the database and the website");
  await run("npm run setup", { cwd: path.resolve("."), timeout: 900000 });
  if (!isClone()) await writeFile(INSTALLED_VERSION_FILE, latest, "utf8");

  const restarted = await restart();
  finish(
    restarted.ok
      ? "✅ Updated. The app is restarting with the new version."
      : "✅ Updated. Close the app and open it again from the desktop icon to use the new version."
  );
}
