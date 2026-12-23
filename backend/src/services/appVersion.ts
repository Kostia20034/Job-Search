/*
 * Which version is installed
 *
 * In plain words: tells which version of the app is running, so it can be compared with the newest
 * one.
 */

import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

// The installed version: the git commit when the folder is a git clone,
// else the one the Update button wrote (.installed-version, not in git).
// A copy from a ZIP that was never updated has no known version.
export const INSTALLED_VERSION_FILE = ".installed-version";

// The installed version, or null when it isn't known
export function installedVersion(): string | null {
  try {
    if (existsSync("../.git"))
      return execSync("git rev-parse HEAD", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    /* not a usable clone */
  }
  try {
    return readFileSync(INSTALLED_VERSION_FILE, "utf8").trim() || null;
  } catch {
    return null;
  }
}
