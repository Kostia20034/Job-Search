/*
 * Learning from what the user types
 *
 * In plain words: when the user answers a question the app could not, the app remembers the answer
 * for next time. Sensitive answers are never remembered.
 */

import { saveReusableAnswer } from "../auto_apply/answerMemory.js";
import { isSensitive } from "../auto_apply/resolveAnswers.js";
import { isWorkAuthorizationQuestion, isImmigrationStatusQuestion } from "../auto_apply/profileAnswers.js";
import { recordFieldIssues, hostOf } from "../database/fieldIssues.js";

// Answers the user typed into questions the extension left empty
// (Lever, Workday, company sites), sent when the user pressed Submit
// or Next. Learned the same way as review corrections on Greenhouse:
// saveReusableAnswer keeps employer-, location- and pay-specific ones
// for this job only; sensitive and legal-status answers are never
// kept. The field (label, type, options; never the value) is counted
// as "user filled it by hand" in the missed fields report.

export type TypedAnswer = { label: string; type: string; options?: string[]; value: string };

// True when the answer is safe to remember
export function learnable(answer: TypedAnswer): boolean {
  const label = String(answer.label ?? "").trim();
  const value = String(answer.value ?? "").trim();
  if (!label || !value || value.length > 2000 || label.length > 1000 || answer.type === "file") return false;
  const question = {
    id: "",
    label,
    type: String(answer.type),
    options: (answer.options ?? []).map(String),
    required: false
  };
  return !isSensitive(question) && !isWorkAuthorizationQuestion(label) && !isImmigrationStatusQuestion(label);
}

// Remembers the safe answers and counts the questions the app missed
export async function learnTyped(
  url: string,
  platform: string,
  input: unknown
): Promise<{ learned: number }> {
  const answers = (Array.isArray(input) ? input : []).slice(0, 60) as TypedAnswer[];
  let learned = 0;
  for (const answer of answers) {
    if (!learnable(answer)) continue;
    try {
      saveReusableAnswer(
        String(answer.label).trim(),
        String(answer.value).trim(),
        url.split(/[?#]/)[0]!.slice(0, 500)
      );
      learned++;
    } catch (error) {
      console.log("Could not save a learned answer:", error instanceof Error ? error.message : error);
    }
  }
  await recordFieldIssues(
    answers
      .filter(a => a && typeof a.label === "string")
      .map(a => ({
        platform,
        host: hostOf(url),
        label: a.label,
        type: a.type,
        reason: "user filled it by hand",
        options: a.options
      }))
  );
  return { learned };
}
