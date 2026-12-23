/*
 * Finding an answer for every question
 *
 * In plain words: the heart of the app. For each question on a form it tries, in this order: the
 * user's profile, answers the user gave before, and only then the AI. What is still open is left
 * for the user.
 */

import { readFile } from "node:fs/promises";

import type { Question } from "./question.js";
import type { Profile } from "./profile.js";
import { generateAnswers, type AIAnswer } from "./groq.js";
import { parseSelections } from "./question.js";
import { reuseAnswers } from "./reuseAnswers.js";
import {
  resolvePersonalAnswer,
  resolveProfileAnswer,
  resolveAgreementAnswer,
  resolveDefaultAnswer,
  resolveSchoolOrAddress,
  resolveVoluntaryAnswer,
  isWorkAuthorizationQuestion,
  isImmigrationStatusQuestion,
  type ApplicationContext
} from "./profileAnswers.js";

// Answers for extracted questions: saved, profile, default, learned
// and AI answers, in that order. Shared by the application pipeline
// (Greenhouse, Lever) and the Chrome extension (Workday).

export type Source = "Profile" | "Restored" | "Reused" | "Agreement" | "AI" | "User";

export type SavedAnswer = AIAnswer & {
  label: string;
  type: string;
  source: Source;
  filled?: boolean;
};

// Why a question is left for the user
export type UnresolvedReason =
  "sensitive" | "no_options" | "ai_needs_input" | "fill_failed" | "missing_after_verify";

export const JOB_DESCRIPTION_LIMIT = 6000;

// Questions with more options than this are not sent to AI
const MAX_AI_OPTIONS = 40;

// Fields where one of the given options has to be picked
export const choices = ["checkbox", "radio", "combobox", "select"];

// Topics that are too personal or too legal to answer automatically
const sensitive =
  /pronoun|disability|accommodation|privacy|consent|data protection|non.competition|non.solicitation|citizen|ethnicity|race|veteran|gender|social security|passport|date of birth|birth date|legal name|address|phone|email|certif|attest|agree|acknowledg|criminal|background check|export.control|clearance|code of conduct|terms|polic(?:y|ies)|declaration/i;

// Options that would record consent or a legal commitment
const consentOption = /\b(?:agree|accept|acknowledge|consent|certify|attest)\b/i;

// Never answered automatically, whatever the label says
export function isSensitive(q: Question): boolean {
  return sensitive.test(q.label) || q.options.some(option => consentOption.test(option));
}

// True when the value fits the question; a choice must be one of the options on the form
export function valid(q: Question, value: unknown): value is string {
  if (typeof value !== "string" || !value.trim() || q.type === "file") return false;

  if (q.type === "checkbox") {
    const selected = parseSelections(value);

    return selected.length > 0 && selected.every(v => q.options.includes(v));
  }

  return !choices.includes(q.type) || q.options.includes(value);
}

// What is needed to answer a form
export type ResolveInput = {
  fields: Question[];
  // Answers saved for this application earlier
  previous: SavedAnswer[];
  profile: Profile;
  context: ApplicationContext;
  jobDescription: string;
  // submit: approved answers only; review: no new answers;
  // batch: learned answers and AI drafts too
  mode: "batch" | "review" | "submit";
  // Company sites ("Fill this page"): AI drafts more freely (groq.ts
  // DRAFT_RULES), because the user reviews every field before Submit
  draftMore?: boolean;
  onProgress?: (stage: string) => void;
};

// Goes through all questions and returns the answers, plus a reason for each one left open
export async function resolveAnswers({
  fields,
  previous,
  profile,
  context,
  jobDescription,
  mode,
  draftMore = false,
  onProgress = () => {}
}: ResolveInput): Promise<{
  answers: Map<string, SavedAnswer>;
  reasons: Map<string, UnresolvedReason>;
}> {
  const batch = mode === "batch";
  const submit = mode === "submit";

  const questions = new Map(fields.map(q => [q.id, q]));

  // AI may map authorization questions only from confirmed facts
  const auth = profile.workAuthorization;
  const authorizationKnown =
    typeof auth?.authorizedToWorkInUS === "boolean" &&
    typeof auth.requiresSponsorshipNow === "boolean" &&
    typeof auth.requiresSponsorshipInFuture === "boolean";

  const answers = new Map<string, SavedAnswer>();

  const unresolved: Question[] = [];

  // Why a question could not be answered automatically
  const reasons = new Map<string, UnresolvedReason>();

  function remember(q: Question, value: string, source: Source) {
    answers.set(q.id, {
      id: q.id,
      value,
      status: "answered",
      label: q.label,
      type: q.type,
      source
    });
  }

  // 4. Resolve known answers
  onProgress("Loading saved answers");

  for (const q of fields) {
    if (q.type === "file") continue;

    // Previously saved answer for this exact question
    const saved = previous.find(
      a =>
        a.id === q.id &&
        a.label === q.label &&
        a.type === q.type &&
        a.status === "answered" &&
        valid(q, a.value)
    );

    // User-confirmed answers always win. Submission uses only
    // the saved (approved) answers, never new ones.
    if (saved && valid(q, saved.value) && (submit || saved.source === "User")) {
      remember(q, saved.value, saved.source);
      continue;
    }

    if (submit) continue;

    // Unknown options: leave for manual review
    if (choices.includes(q.type) && !q.options.length) {
      reasons.set(q.id, "no_options");
      continue;
    }

    // Agreements the user opted in to accepting
    const agreement = resolveAgreementAnswer(q, profile);

    if (agreement && valid(q, agreement.value)) {
      remember(q, agreement.value, "Agreement");
      continue;
    }

    // Profile answers
    const personal = resolvePersonalAnswer(q, profile);

    const authorization = resolveProfileAnswer(q, profile);

    // Pay, "how did you hear", and default "No" answers
    const defaults = resolveDefaultAnswer(q, profile, context);

    // University dropdowns and postal address questions
    const schoolOrAddress = resolveSchoolOrAddress(q, profile);

    // Employer-worded self-identification (gender, race, veteran)
    const voluntary = resolveVoluntaryAnswer(q, profile);

    const known = personal ?? authorization ?? defaults ?? schoolOrAddress ?? voluntary;

    if (known && valid(q, known.value)) {
      remember(q, known.value, "Profile");
      continue;
    }

    // Sensitive and legal-status questions stay manual.
    // Other work authorization wordings go to AI only when
    // the profile states every authorization fact.
    if (
      isSensitive(q) ||
      isImmigrationStatusQuestion(q.label) ||
      (isWorkAuthorizationQuestion(q.label) && !authorizationKnown)
    ) {
      reasons.set(q.id, "sensitive");
      continue;
    }

    // Restore previously saved answers
    if (saved && valid(q, saved.value)) {
      remember(q, saved.value, saved.source || "Restored");
      continue;
    }

    if (batch) {
      unresolved.push(q);
    }
  }

  // 5. Reuse learned answers and generate AI drafts
  if (batch) {
    const { reused } = reuseAnswers(unresolved);

    for (const a of reused) {
      const q = questions.get(a.id);

      if (q && a.status === "answered" && valid(q, a.value)) {
        remember(q, a.value, "Reused");
      }
    }

    // AI drafts every remaining non-sensitive question.
    // Sensitive and legal-status questions never reach this
    // list; they were filtered out above.
    const aiQuestions = unresolved.filter(
      q =>
        !answers.has(q.id) &&
        // Huge option lists (e.g. every university) cost too many
        // tokens; those come from the profile or manual review
        q.options.length <= MAX_AI_OPTIONS &&
        !isSensitive(q) &&
        !isImmigrationStatusQuestion(q.label) &&
        (authorizationKnown || !isWorkAuthorizationQuestion(q.label))
    );

    for (const q of aiQuestions) {
      reasons.set(q.id, "ai_needs_input");
    }

    if (aiQuestions.length) {
      onProgress("Generating AI answers");

      try {
        const resume = await readFile("resume.txt", "utf8");

        const aiProfile = {
          education: profile.education,
          employment: profile.employment,
          // An unset switch is "not stated", never "No"
          preferences: {
            ...profile.preferences,
            fullTimeAfterGraduation: profile.preferences?.fullTimeAfterGraduation === true ? true : undefined
          },
          links: profile.links,
          ...(authorizationKnown ? { workAuthorization: profile.workAuthorization } : {})
        };

        const generated = await generateAnswers(aiQuestions, aiProfile, resume, jobDescription, draftMore);

        for (const a of generated) {
          const q = aiQuestions.find(q => q.id === a.id);

          if (q && a.status === "answered" && valid(q, a.value)) {
            remember(q, a.value, "AI");
            reasons.delete(q.id);
          }
        }
      } catch (error) {
        console.log("AI unavailable; continuing to review:", error instanceof Error ? error.message : error);
      }
    }
  }

  return { answers, reasons };
}
