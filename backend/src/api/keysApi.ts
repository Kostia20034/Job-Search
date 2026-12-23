/*
 * Saving the keys for the AI services
 *
 * In plain words: a "key" is like a password that lets the app use a free AI service. This file
 * tests a new key, saves it on this computer and never shows it again.
 */

import { readFile, rename, writeFile } from "node:fs/promises";

// Keys entered in the website's Set up and Settings screens. Each key
// is tested against its service before it is saved to backend/.env;
// keys are never sent back to the page or logged.

const ENV_FILE = ".env";

export type KeyName = "groq" | "gemini";

// The name each key has in the settings file (.env)
const VARIABLE: Record<KeyName, string> = {
  groq: "GROQ_API_KEY",
  gemini: "GEMINI_API_KEY"
};

// Which keys are set: only yes or no, never the key itself
export function keyStatus() {
  const has = (name: string) => Boolean(process.env[name]?.trim());
  return {
    groq: has("GROQ_API_KEY"),
    gemini: has("GEMINI_API_KEY"),
    gmail: has("GMAIL_REFRESH_TOKEN")
  };
}

// True when the service accepts the request, so the key works
async function reachable(url: string, init: RequestInit = {}): Promise<boolean> {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(10000) });
    return response.ok;
  } catch {
    return false;
  }
}

// True when the service accepts the key
export async function testKey(name: KeyName, value: string): Promise<boolean> {
  const key = value.trim();
  if (!key || key.length > 200 || /\s/.test(key)) return false;
  if (name === "groq") {
    return reachable("https://api.groq.com/openai/v1/models", {
      headers: { authorization: `Bearer ${key}` }
    });
  }
  return reachable("https://generativelanguage.googleapis.com/v1beta/models", {
    headers: { "x-goog-api-key": key }
  });
}

// Sets variables in .env (other lines kept) and in this process
export async function writeEnv(values: Record<string, string>): Promise<void> {
  const text = await readFile(ENV_FILE, "utf8").catch(() => "");
  const lines = text.split(/\r?\n/);

  for (const [name, value] of Object.entries(values)) {
    if (!/^[A-Z_]+$/.test(name) || /[\r\n]/.test(value)) throw new Error("Invalid setting");
    const index = lines.findIndex(line => line.startsWith(`${name}=`));
    if (index >= 0) lines[index] = `${name}=${value}`;
    else lines.push(`${name}=${value}`);
    process.env[name] = value;
  }

  // Written whole, then swapped in: a crash never leaves half a file
  await writeFile(`${ENV_FILE}.tmp`, lines.join("\n"), "utf8");
  await rename(`${ENV_FILE}.tmp`, ENV_FILE);
}

// Tests and saves the keys given; tells which were wrong
export async function saveKeys(input: Partial<Record<KeyName, string>>) {
  const wrong: KeyName[] = [];
  const good: Record<string, string> = {};

  for (const name of Object.keys(VARIABLE) as KeyName[]) {
    const value = input[name]?.trim();
    if (!value) continue;
    if (await testKey(name, value)) good[VARIABLE[name]] = value;
    else wrong.push(name);
  }

  if (Object.keys(good).length) await writeEnv(good);
  return { saved: Object.keys(good).length, wrong, status: keyStatus() };
}
