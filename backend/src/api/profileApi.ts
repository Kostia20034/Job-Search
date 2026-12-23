/*
 * The Profile screen
 *
 * In plain words: reads and saves the user's own details, resume and learned answers. A copy is
 * made before every change, so nothing is lost by mistake.
 */

import fs from "node:fs/promises";
import { keyStatus } from "./keysApi.js";
import path from "node:path";
import { normalize } from "../auto_apply/answerMemory.js";
import { saveResumeText } from "../resume/resumeText.js";
import { documentsDir } from "../config/account.js";

// Profile screen of the web UI: reads and edits profile.json (plain
// fields only, same types as before), replaces the resume, and lists
// or removes learned answers (answers.json). Before every change the
// current file is copied to backups/ (outside git).

const PROFILE = path.resolve("profile.json");
const ANSWERS = path.resolve("answers.json");
const DOCUMENTS = documentsDir();

// Sections and fields the UI may change (settings have their own screen)
const EDITABLE: Record<string, string[]> = {
  personal: ["firstName", "lastName", "email", "phone"],
  address: ["street", "apartment", "city", "state", "stateCode", "zipCode", "country", "county"],
  links: ["linkedin", "github"],
  education: [
    "university",
    "degree",
    "major",
    "startMonth",
    "startYear",
    "graduationMonth",
    "graduationYear"
  ],
  employment: ["company", "title", "startMonth", "startYear", "endMonth", "endYear", "current"],
  preferences: [
    "relocation",
    "preferredLocation",
    "candidateLocation",
    "internSeason",
    "idealStartDate",
    "onsiteWorkAccepted",
    "hoursPerWeekDuringSchool",
    "fullTimeAfterGraduation"
  ],
  workAuthorization: ["authorizedToWorkInUS", "requiresSponsorshipNow", "requiresSponsorshipInFuture"],
  voluntaryIdentification: [
    "gender",
    "hispanicEthnicity",
    "veteranStatus",
    "race",
    "disabilityStatus",
    "transgender"
  ],
  applicationInfo: [
    "preferredName",
    "pronouns",
    "hourlyRate",
    "annualSalary",
    "heardAbout",
    "acceptAgreements",
    "atLeast18"
  ]
};

// Numbers even when the profile has no value yet (a new copy)
const NUMBERS = new Set([
  "applicationInfo.hourlyRate",
  "applicationInfo.annualSalary",
  "education.startYear",
  "education.graduationYear",
  "preferences.hoursPerWeekDuringSchool"
]);

// Switches even when the profile has no value yet (off = not stated)
const BOOLEANS = new Set(["preferences.fullTimeAfterGraduation"]);

// Keeps a dated copy of a file before it changes
async function backup(file: string) {
  const dir = path.resolve("backups");
  await fs.mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await fs.copyFile(file, path.join(dir, `${path.basename(file, ".json")}-${stamp}.json`)).catch(() => {});
}

// Saves a file safely: the new version is written next to the old one, then takes its place
async function writeJson(file: string, data: unknown) {
  await backup(file);
  await fs.writeFile(`${file}.tmp`, JSON.stringify(data, null, 2));
  await fs.rename(`${file}.tmp`, file);
}

// Reads a file, or gives the fallback when there is none yet
const readJson = async (file: string, fallback: any) =>
  JSON.parse(await fs.readFile(file, "utf8").catch(() => JSON.stringify(fallback)));

// What the Profile screen shows
export async function getProfile() {
  const profile = await readJson(PROFILE, {});
  const sections = Object.fromEntries(
    Object.entries(EDITABLE).map(([section, keys]) => [
      section,
      Object.fromEntries(
        keys.map(k => [k, profile[section]?.[k] ?? (BOOLEANS.has(`${section}.${k}`) ? false : null)])
      )
    ])
  );
  return {
    sections,
    resume: profile.documents?.resume ? path.basename(profile.documents.resume) : null,
    // A new copy: the Set up screen asks for these first
    keys: keyStatus(),
    setupNeeded:
      !profile.personal?.firstName ||
      !profile.documents?.resume ||
      (!keyStatus().groq && !keyStatus().gemini) ||
      Object.values(profile.workAuthorization ?? {}).some(v => typeof v !== "boolean") ||
      !Object.keys(profile.workAuthorization ?? {}).length
  };
}

// Only known fields; a value keeps the type it had (or is text)
export async function updateProfile(input: any) {
  const profile = await readJson(PROFILE, {});
  for (const [section, keys] of Object.entries(EDITABLE)) {
    const given = input?.[section];
    if (!given || typeof given !== "object") continue;
    profile[section] ??= {};
    for (const key of keys) {
      if (!(key in given)) continue;
      const value = given[key];
      const before = profile[section][key];
      const type = NUMBERS.has(`${section}.${key}`)
        ? "number"
        : BOOLEANS.has(`${section}.${key}`)
          ? "boolean"
          : before === null || before === undefined
            ? typeof value
            : typeof before;
      if (type === "boolean" && typeof value === "boolean") profile[section][key] = value;
      else if (type === "number" && value !== "" && Number.isFinite(Number(value)))
        profile[section][key] = Number(value);
      else if (type === "string" && (typeof value === "string" || typeof value === "number"))
        profile[section][key] = String(value).trim().slice(0, 300);
    }
  }
  await writeJson(PROFILE, profile);
  return getProfile();
}

// New resume (PDF, base64), kept outside the repository; resume.txt
// is replaced too
export async function replaceResume(input: any) {
  const data = Buffer.from(String(input?.base64 ?? ""), "base64");
  if (data.length < 100 || data.length > 8_000_000 || data.subarray(0, 4).toString() !== "%PDF") {
    throw new Error("Please choose a PDF file under 8 MB.");
  }
  // resume.txt (what the AI reads) is made from the same PDF
  if (!(await saveResumeText(new Uint8Array(data)))) {
    throw new Error(
      "This PDF has no readable text (a scanned image?). Save your resume as a text PDF and try again."
    );
  }
  await fs.mkdir(DOCUMENTS, { recursive: true });
  const name = `${String(input?.name ?? "resume")
    .replace(/\.pdf$/i, "")
    .replace(/[^\w.-]+/g, "_")
    .slice(0, 60)}.pdf`;
  const file = path.join(DOCUMENTS, name);
  await fs.writeFile(file, data);
  const profile = await readJson(PROFILE, {});
  profile.documents = { ...profile.documents, resume: file };
  await writeJson(PROFILE, profile);
  return getProfile();
}

// Learned answers reused for any job, newest per question
export async function getAnswers() {
  const saved: { question: string; answer: string; reusable?: boolean }[] = await readJson(ANSWERS, []);
  const byQuestion = new Map<string, { question: string; answer: string }>();
  for (const item of saved) {
    if (item.reusable)
      byQuestion.set(normalize(item.question), { question: item.question, answer: item.answer });
  }
  return { total: saved.length, reusable: [...byQuestion.values()].reverse() };
}

// Forget a learned answer (every copy of that question)
export async function forgetAnswer(question: string) {
  const saved: { question: string }[] = await readJson(ANSWERS, []);
  const key = normalize(String(question));
  const kept = saved.filter(item => normalize(item.question) !== key);
  if (kept.length !== saved.length) await writeJson(ANSWERS, kept);
  return getAnswers();
}
