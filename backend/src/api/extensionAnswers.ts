/*
 * Answers for a form that is open in the browser
 *
 * In plain words: the Chrome extension sends the questions it sees on a form. This file finds the
 * answers, saves them with the application and sends them back.
 */

import { pool } from "../database/connection.js";
import { loadProfile } from "../auto_apply/profile.js";
import type { Question } from "../auto_apply/question.js";
import { resolveAnswers, JOB_DESCRIPTION_LIMIT, type SavedAnswer } from "../auto_apply/resolveAnswers.js";

// Questions the Chrome extension read on a page (Workday step or any
// company career site), answered with the shared resolver and saved
// on the application. Page text is untrusted data: only labels and
// options are used, and only as question text.

export type ExtensionQuestion = {
  id: string;
  label: string;
  type: string;
  options: string[];
  required: boolean;
};

export type ApplicationRow = {
  id: number | string;
  company_name: string;
  status: string;
  form_data: { answers?: SavedAnswer[]; questions?: Question[] } | null;
};

// The kinds of questions the app can answer
const QUESTION_TYPES = ["text", "textarea", "select", "radio", "checkbox"];

// Takes the questions of one page and returns the answers, plus the questions that are left for
// the user
export async function answerForApplication(
  app: ApplicationRow,
  input: ExtensionQuestion[],
  platform: "workday" | "page",
  jobDescription: unknown,
  save = true
) {
  if (app.status === "submitted") {
    return { id: Number(app.id), submitted: true, answers: [], unanswered: [] };
  }

  const fields: Question[] = input
    .filter(
      q => q && typeof q.id === "string" && typeof q.label === "string" && QUESTION_TYPES.includes(q.type)
    )
    .slice(0, 80)
    .map(q => ({
      id: q.id.slice(0, 300),
      label: q.label.slice(0, 1000),
      type: q.type,
      options: Array.isArray(q.options) ? q.options.map(String).slice(0, 300) : [],
      required: Boolean(q.required)
    }));

  // Labels and types only (no values), to adjust the extension
  console.log(
    `${platform === "workday" ? "Workday step" : "Page"} for #${app.id} ${app.company_name}: ` +
      fields
        .map(
          q =>
            `${q.label.slice(0, 60)} (${q.type}${
              q.options.length > 12
                ? `, ${q.options.length} options`
                : q.options.length
                  ? `: ${q.options.map(o => o.slice(0, 30)).join(" / ")}`
                  : ""
            })`
        )
        .join("; ")
  );

  const previous: SavedAnswer[] = Array.isArray(app.form_data?.answers) ? app.form_data!.answers! : [];

  const { answers, reasons } = await resolveAnswers({
    fields,
    previous,
    profile: await loadProfile(),
    context: {
      company: app.company_name,
      appliedBefore: false
    },
    jobDescription: typeof jobDescription === "string" ? jobDescription.slice(0, JOB_DESCRIPTION_LIMIT) : "",
    mode: "batch",
    // The user checks every field before Submit, so the AI drafts the
    // rest too (shown in yellow); never work permission or legal terms
    draftMore: true
  });

  // Keep answers and questions of every step, newest first
  const answered = [...answers.values()];
  const saved = [...answered, ...previous.filter(a => !answers.has(a.id))];
  const savedQuestions: Question[] = Array.isArray(app.form_data?.questions) ? app.form_data!.questions! : [];

  if (save)
    await pool.query(
      `
    UPDATE applications
    SET form_data = form_data || $2::jsonb, updated_at = NOW()
    WHERE id = $1 AND status <> 'submitted'
  `,
      [
        app.id,
        JSON.stringify({
          platform,
          answers: saved,
          questions: [...fields, ...savedQuestions.filter(q => !fields.some(f => f.id === q.id))],
          savedAt: new Date().toISOString()
        })
      ]
    );

  return {
    id: Number(app.id),
    submitted: false,
    answers: answered.map(a => ({ id: a.id, value: a.value, source: a.source })),
    unanswered: fields
      .filter(q => !answers.has(q.id))
      .map(q => ({ id: q.id, label: q.label, reason: reasons.get(q.id) ?? "no_answer" }))
  };
}
