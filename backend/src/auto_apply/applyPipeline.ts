
import { requiresClearance } from "../filters/eligibility.js";
import "dotenv/config";
import { chromium } from "playwright";

import { loadProfile } from "./profile.js";
import { platformFor } from "./platforms.js";

import type { Question } from "./extractQuestions.js";

import {
  aiRequestCount,
  aiProvidersUsed
} from "./groq.js";

import { mapAnswers } from "./answerMapper.js";

import { readAnswers } from "./readAnswers.js";
import {
  readOverrides,
  applyOverrides,
  type StandardOverride
} from "./standardOverrides.js";
import { saveReusableAnswer } from "./answerMemory.js";
import { submitForm, waitForReviewDone } from "./submitGreenhouse.js";
import { requestVerificationCode } from "./codeRelay.js";
import {
  captureReviewFiles,
  saveReviewFiles,
  restoreReviewFiles,
  type ReviewFile
} from "./reviewFiles.js";

import {
  isWorkAuthorizationQuestion,
  isImmigrationStatusQuestion
} from "./profileAnswers.js";
import {
  resolveAnswers,
  isSensitive,
  JOB_DESCRIPTION_LIMIT,
  type Source,
  type SavedAnswer,
  type UnresolvedReason
} from "./resolveAnswers.js";

import {
  updateApplicationStatus
} from "../database/applicationRepository.js";

import { pool } from "../database/connection.js";
import { recordFieldIssues, hostOf } from "../database/fieldIssues.js";
import { coverLetterInputId } from "./greenhouse.js";
import { writeCoverLetter, saveCoverLetterPdf } from "../coverLetter/coverLetter.js";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { isDemoAccount, DEMO_REFUSED } from "../config/account.js";

function progress(stage: string) {
  console.log(`PROGRESS: ${stage}`);
}

function matches(q: Question, id: string) {
  return (
    q.id === id ||
    `${q.id}[]` === id ||
    (
      ["checkbox", "radio"].includes(q.type) &&
      id.match(/^question_\d+/)?.[0] === q.id
    )
  );
}

async function main() {

  const url = process.argv[2];

  if (!url) {
    throw new Error("Missing application URL");
  }

  // Greenhouse or Lever, chosen from the URL
  const platform = platformFor(url);

  if (!platform) {
    throw new Error("Unsupported application URL");
  }

  // --batch: prepare; --review: user corrects in a visible browser;
  // --submit: restore approved answers and submit
  const modes = ["--batch", "--review", "--submit"]
    .filter(mode => process.argv.includes(mode));

  if (modes.length !== 1) {
    throw new Error("Choose exactly one mode: --batch, --review or --submit");
  }

  if (modes[0] === "--submit" && isDemoAccount()) throw new Error(DEMO_REFUSED);

  const batch = modes[0] === "--batch";
  const review = modes[0] === "--review";
  const submit = modes[0] === "--submit";

  const profile = await loadProfile();

  // Load previously saved application and its job description
  const stored = await pool.query(
    `SELECT a.id, a.form_data, a.status, a.company_name, a.title, j.description,
            EXISTS (
              SELECT 1 FROM applications o
              WHERE o.company_name = a.company_name
                AND o.application_url <> a.application_url
                AND o.status = 'submitted'
            ) AS applied_before
     FROM applications a
     LEFT JOIN jobs j ON j.id::text = a.job_id
     WHERE a.application_url = $1`,
    [url]
  );

  // Used by default answers ("Have you applied to us before?")
  const context = {
    company: String(stored.rows[0]?.company_name ?? ""),
    appliedBefore: stored.rows[0]?.applied_before === true
  };

  // Missed fields are recorded for fixing the code (npm run issues)
  const applicationId = Number(stored.rows[0]?.id) || null;
  const issueOf = (f: { label: string; type?: string | null | undefined; options?: string[] | undefined }, reason: string) => ({
    platform: platform.name, host: hostOf(url), label: f.label, type: f.type,
    options: f.options, reason, applicationId
  });

  const jobDescription: string =
    typeof stored.rows[0]?.description === "string"
      ? stored.rows[0].description.slice(0, JOB_DESCRIPTION_LIMIT)
      : "";

  if (stored.rows[0]?.status === "submitted") {
    throw new Error("Application already submitted");
  }

  if (
    review &&
    (
      !stored.rows[0]?.form_data?.savedAt ||
      ["processing", "queued", "job_closed"]
        .includes(stored.rows[0]?.status)
    )
  ) {
    throw new Error("Application is not available for review");
  }

  // The bot claims approved applications (status processing)
  // before starting a submission
  if (
    submit &&
    (
      stored.rows[0]?.status !== "processing" ||
      stored.rows[0]?.form_data?.approval?.state !== "approved"
    )
  ) {
    throw new Error("Application is not approved for submission");
  }

  const previous: SavedAnswer[] =
    Array.isArray(stored.rows[0]?.form_data?.answers)
      ? stored.rows[0].form_data.answers
      : [];

  const savedQuestions: Question[] =
    Array.isArray(stored.rows[0]?.form_data?.questions)
      ? stored.rows[0].form_data.questions
      : [];

  // Standard fields the user filled during review
  const overrides: StandardOverride[] =
    Array.isArray(stored.rows[0]?.form_data?.standardOverrides)
      ? stored.rows[0].form_data.standardOverrides
      : [];

  // Files the user attached during an earlier review
  const reviewFiles: ReviewFile[] =
    Array.isArray(stored.rows[0]?.form_data?.reviewFiles)
      ? stored.rows[0].form_data.reviewFiles
      : [];

  // Final status for review and submit modes.
  // A submitted application is never changed again.
  // The cover letter written for this application (kept on review)
  let coverLetter: unknown = stored.rows[0]?.form_data?.coverLetter ?? null;

  async function setStatus(
    status: string,
    error: string | null,
    formData: object = {}
  ) {
    await pool.query(`
      UPDATE applications
      SET status = $2,
          last_error = $3,
          form_data = form_data || $4::jsonb,
          submitted_at = CASE WHEN $2 = 'submitted'
            THEN NOW() ELSE submitted_at END,
          updated_at = NOW()
      WHERE application_url = $1
        AND status <> 'submitted'
    `, [url, status, error, JSON.stringify(formData)]);
  }

  // Preparation runs in a hidden browser (HEADLESS=false shows it).
  // Review needs a visible window. Submission uses a real window
  // started minimized, out of the way but on the taskbar.
  const browser = await chromium.launch({
    headless: batch && process.env.HEADLESS !== "false",
    args: submit ? ["--start-minimized"] : []
  });

  try {

    // 1. Open application
    progress("Opening application");

    const page = await browser.newPage();

    page.setDefaultTimeout(3000);

    await page.goto(platform.applyUrl(url), {
      waitUntil: "domcontentloaded",
      timeout: 30000
    });

    const onPlatform = () => {
      const landed = new URL(page.url());
      return landed.protocol === "https:" && platform.hosts.includes(landed.hostname);
    };

    // Sent to the company's own site: the platform's own form instead
    const fallback = onPlatform() ? null : platform.fallbackUrl?.(url);
    if (fallback) {
      await page.goto(fallback, { waitUntil: "domcontentloaded", timeout: 30000 });
    }

    if (!onPlatform()) {
      throw new Error("Unexpected application redirect");
    }

    // Closed job
    if (await platform.isClosed(page)) {
      await updateApplicationStatus(
        url,
        "job_closed",
        `${platform.name} returned an unavailable job page.`
      );

      await pool.query(
        `UPDATE jobs
         SET active = FALSE
         WHERE application_url = $1`,
        [url]
      );

      console.log("Completed: job_closed");

      return;
    }

    // Not eligible: the job page asks for a security clearance or
    // U.S. citizenship
    if (!review && !submit && requiresClearance(
      `${jobDescription} ${await page.locator("body").innerText({ timeout: 5000 }).catch(() => "")}`
    )) {
      await updateApplicationStatus(url, "job_closed", "Not eligible: requires a security clearance or U.S. citizenship.");
      console.log("Completed: job_closed (not eligible)");
      return;
    }

    // 2. Standard information
    progress("Filling profile and documents");

    const standard = await platform.fillStandard(page, profile);

    // The user's own values win over the profile fill
    await applyOverrides(page, overrides, standard);

    // 3. Extract custom and missing standard fields
    progress("Extracting questions");

    const fields = await platform.extractQuestions(page, standard);

    const questions = new Map(
      fields.map(q => [q.id, q])
    );

    // Submission stops if custom questions changed since approval
    if (submit) {
      const sorted = (options: string[]) =>
        JSON.stringify([...options].sort());

      const changed = fields.filter(q => {
        if (!platform.isCustomQuestion(q.id)) return false;

        const saved = savedQuestions.find(s => s.id === q.id);

        return (
          !saved ||
          saved.label !== q.label ||
          saved.type !== q.type ||
          sorted(saved.options) !== sorted(q.options)
        );
      });

      if (changed.length) {
        const labels = changed.map(q => q.label).join("; ");

        await setStatus(
          "manual_review",
          `Questions changed since approval: ${labels}`.slice(0, 8000),
          { approval: { state: "pending" } }
        );

        console.log(`Completed: manual_review; questions changed: ${labels}`);

        return;
      }
    }

    // 4–5. Saved, profile, default, learned and AI answers
    const { answers, reasons } = await resolveAnswers({
      fields,
      previous,
      profile,
      context,
      jobDescription,
      mode: submit ? "submit" : batch ? "batch" : "review",
      onProgress: progress
    });

    // 6. Fill answers and validate
    progress("Filling and verifying answers");

    const mapped = await mapAnswers(
      page,
      fields,
      [...answers.values()],
      profile.documents.transcript
    );

    // Cover letter (Greenhouse upload field): written once, then kept
    // and uploaded again like a file the user picked. Never at submit.
    if (platform.name === "greenhouse" && !submit && applicationId) {
      const inputId = await coverLetterInputId(page);

      if (inputId && !reviewFiles.some(f => f.id === inputId)) {
        progress("Writing a cover letter");
        try {
          const letter = await writeCoverLetter({
            profile,
            resume: await readFile("resume.txt", "utf8").catch(() => ""),
            company: context.company,
            title: String(stored.rows[0]?.title ?? ""),
            jobDescription: jobDescription ||
              (await page.locator("body").innerText({ timeout: 5000 }).catch(() => "")).slice(0, 6000)
          });

          if (letter) {
            const file = await saveCoverLetterPdf(letter, profile, context.company, applicationId);
            reviewFiles.push({ id: inputId, name: path.basename(file), file });
            coverLetter = { file, paragraphs: letter.paragraphs, provider: letter.provider, writtenAt: new Date().toISOString() };
          } else {
            console.log("No usable cover letter; the field stays for the user.");
          }
        } catch (error) {
          console.error("Cover letter failed:", error instanceof Error ? error.message : error);
        }
      }
    }

    for (const id of await restoreReviewFiles(page, reviewFiles)) {
      mapped.filledIds.add(id);
    }

    await platform.refillStandard(
      page,
      profile,
      standard
    );

    const report = await platform.verify(page);

    // Keep every resolved answer, including drafts that failed to fill
    const allAnswers: SavedAnswer[] = [...answers.values()].map(a => ({
      ...a,
      filled: mapped.filledIds.has(a.id)
    }));

    const issues = new Map<string, string>();

    // Missing required fields
    for (const f of report.missing) {

      const q = fields.find(q => matches(q, f.id));

      issues.set(
        q?.id || f.id,
        q?.label || f.label
      );
    }

    // Failed standard and custom fields
    for (const id of [
      ...standard.failedIds,
      ...mapped.failedIds
    ]) {
      if (!mapped.filledIds.has(id)) {
        issues.set(
          id,
          questions.get(id)?.label || id
        );
      }
    }

    // A preselected answer is not necessarily confirmed
    for (const q of fields) {
      if (
        q.required &&
        platform.isCustomQuestion(q.id) &&
        !mapped.filledIds.has(q.id)
      ) {
        issues.set(q.id, q.label || q.id);
      }
    }

    // Clicks submit, confirms and records the result. Used by
    // submit mode and by "Save & submit" in the review window.
    async function submitApplication(): Promise<void> {
      // Demo account: a made-up person is never submitted
      if (isDemoAccount()) throw new Error(DEMO_REFUSED);
      progress("Submitting application");

      const clickedAt = new Date().toISOString();

      const result = await submitForm(
        page,
        async () => {
          // Recorded first, so a crash can never lead to a resubmission
          await pool.query(`
            UPDATE applications
            SET form_data = form_data || $2::jsonb, updated_at = NOW()
            WHERE application_url = $1
          `, [url, JSON.stringify({ submission: { clickedAt } })]);
        },
        // Emailed verification code, from Gmail or typed in the app
        attempt => requestVerificationCode(attempt),
        // CAPTCHA: the bot tells the user to solve it in the browser
        reason => console.log(`HUMAN_REQUIRED: ${reason}`)
      );

      if (result.state === "submitted") {
        await setStatus("submitted", null, {
          submission: {
            clickedAt,
            confirmedAt: new Date().toISOString(),
            confirmationUrl: page.url()
          }
        });

      } else if (result.state === "blocked") {
        // Nothing was sent; approval still stands
        await setStatus("approved", `Submission stopped: ${result.reason}`);

      } else {
        await setStatus(
          "failed",
          `Submit clicked but not confirmed (${result.reason}). ` +
          "Check your email before retrying."
        );
      }

      console.log(
        `Completed: ${result.state}` +
        ("reason" in result ? `; ${result.reason}` : "")
      );
    }

    // 7a. Submission of an approved application
    if (submit) {
      if (issues.size || !report.ready) {
        const labels = [...issues.values()].join("; ");

        await setStatus(
          "manual_review",
          `Required fields not ready: ${labels}`.slice(0, 8000),
          { approval: { state: "pending" } }
        );

        console.log(`Completed: manual_review; not ready: ${labels}`);

        return;
      }

      await submitApplication();

      return;
    }

    // 7b. Review in a visible browser
    if (review) {
      console.log(
        `Review: ${report.filled}/${report.required} ` +
        `required fields; ${issues.size} unresolved.`
      );

      for (const label of issues.values()) {
        console.log(`- ${label}`);
      }

      // Standard fields the app could not fill: their values are
      // saved after review so submit can restore them
      const overrideIds = [...new Set([
        ...overrides.map(o => o.id),
        ...standard.failedIds,
        ...report.missing
          .map(f => f.id)
          .filter(id => !fields.some(q => matches(q, id)))
      ])];

      progress("Waiting for review");

      const picked = await captureReviewFiles(page);

      const outcome = await waitForReviewDone(page);

      // The user submitted the form themselves during review
      if (outcome === "submitted") {
        await setStatus("submitted", null, {
          submission: {
            confirmedAt: new Date().toISOString(),
            confirmationUrl: page.url(),
            via: "review"
          }
        });

        console.log("Completed: submitted during review");

        return;
      }

      if (outcome !== "done" && outcome !== "submit") {
        console.log(`Completed: review_${outcome}; nothing saved`);
        return;
      }

      const values = await readAnswers(page, fields);
      const standardValues = await readOverrides(page, overrideIds);
      const final = await platform.verify(page);

      const reviewed: SavedAnswer[] = [];

      for (const q of fields) {
        let value = values.get(q.id);

        if (!value) continue;

        const prior = answers.get(q.id);

        // Phone country selects display only the dial code
        if (
          q.type === "combobox" &&
          !q.options.includes(value) &&
          prior?.value?.endsWith(` ${value}`)
        ) {
          value = prior.value;
        }

        const source: Source =
          prior?.value === value ? prior.source : "User";

        reviewed.push({
          id: q.id,
          value,
          status: "answered",
          label: q.label,
          type: q.type,
          source,
          filled: true
        });

        // Confirmed corrections improve future applications,
        // except sensitive and legal answers
        if (
          source === "User" &&
          !isSensitive(q) &&
          !isWorkAuthorizationQuestion(q.label) &&
          !isImmigrationStatusQuestion(q.label)
        ) {
          try {
            saveReusableAnswer(q.label, value, url);
          } catch (error) {
            console.log("Could not save reusable answer:", error);
          }
        }
      }

      // New files replace earlier ones for the same question
      const newFiles = await saveReviewFiles(page, url, picked);
      const keptFiles = [
        ...reviewFiles.filter(f => !newFiles.some(n => n.id === f.id)),
        ...newFiles
      ];

      const stillMissing = final.missing.map(f => {
        const q = fields.find(q => matches(q, f.id));

        return {
          id: q?.id || f.id,
          label: q?.label || f.label,
          type: q?.type ?? null,
          options: q?.options ?? [],
          required: true,
          reason: "missing_after_verify" as UnresolvedReason
        };
      });

      const status =
        final.ready && !stillMissing.length
          ? "ready_for_review"
          : "manual_review";

      // Answers the user had to give by hand: what the app missed
      await recordFieldIssues([
        ...reviewed
          .filter(a => a.source === "User")
          .map(a => issueOf({ ...a, options: fields.find(q => q.id === a.id)?.options }, "user_filled")),
        ...stillMissing.map(f => issueOf(f, f.reason))
      ]);

      await setStatus(status, null, {
        answers: reviewed,
        unresolved: stillMissing,
        manualIssues: stillMissing.map(({ id, label }) => ({ id, label })),
        validation: final,
        unverifiedAnswerIds: [],
        approval: { state: "pending" },
        standardOverrides: standardValues,
        reviewFiles: keptFiles,
        reviewedAt: new Date().toISOString()
      });

      // "Save & submit": clicking it is the user's approval. Only a
      // fully verified application is submitted; the claim makes a
      // second submission impossible.
      if (outcome === "submit" && status === "ready_for_review") {
        const claimed = await pool.query(`
          UPDATE applications
          SET status = 'processing',
              updated_at = NOW(),
              form_data = form_data || jsonb_build_object('approval',
                jsonb_build_object('state', 'approved', 'approvedAt', NOW(), 'via', 'review'))
          WHERE application_url = $1 AND status = 'ready_for_review'
        `, [url]);

        if (claimed.rowCount === 1) {
          await submitApplication();
          return;
        }
      }

      console.log(
        `Completed: ${status}; ` +
        `${final.filled}/${final.required} required fields; ` +
        `${reviewed.filter(a => a.source === "User").length} corrections.` +
        (outcome === "submit" ? " Not submitted: required fields missing." : "")
      );

      return;
    }

    // 8. Collect unresolved fields for review
    progress("Saving application");

    const failedIds = new Set([
      ...standard.failedIds,
      ...mapped.failedIds
    ]);

    const unresolvedIds = new Set<string>([
      ...issues.keys(),
      // Optional questions nothing could answer
      ...[...reasons.keys()].filter(id =>
        !mapped.filledIds.has(id)
      )
    ]);

    const unresolvedFields = [...unresolvedIds].map(id => {
      const q = questions.get(id);

      const reason: UnresolvedReason =
        reasons.get(id) ??
        (failedIds.has(id) ? "fill_failed" : "missing_after_verify");

      return {
        id,
        label: q?.label || issues.get(id) || id,
        type: q?.type ?? null,
        options: q?.options ?? [],
        required: q
          ? q.required || report.missing.some(f => matches(q, f.id))
          : true,
        reason
      };
    });

    await recordFieldIssues(unresolvedFields.map(f => issueOf(f, f.reason)));

    const manualIssues = [...issues]
      .map(([id, label]) => ({ id, label }));

    // 9. Determine application status
    const status =
      issues.size || !report.ready
        ? "manual_review"
        : "ready_for_review";

    // 10. Persist application state
    const formData = {
      questions: fields,

      answers: allAnswers,

      standardFields: standard.filled,

      uploadedFiles: mapped.uploadedFiles,

      // Kept when an application is prepared again
      standardOverrides: overrides,
      reviewFiles,
      coverLetter,

      failedIds: [...failedIds],

      manualIssues,

      unresolved: unresolvedFields,

      validation: report,

      jobDescriptionUsed: jobDescription.length > 0,

      aiRequests: aiRequestCount(),

      aiProviders: aiProvidersUsed(),

      approval: { state: "pending" },

      unverifiedAnswerIds: allAnswers
        .filter(a =>
          a.filled &&
          ["AI", "Restored", "Reused"].includes(a.source)
        )
        .map(a => a.id),

      savedAt: new Date().toISOString()
    };

    await pool.query(`
      UPDATE applications
      SET form_data = $2::jsonb,
          status = $3,
          last_error = NULL,
          updated_at = NOW()
      WHERE application_url = $1
        AND status = 'processing'
    `, [
      url,
      JSON.stringify(formData),
      status
    ]);

    console.log(
      `Completed: ${status}; ` +
      `${report.filled}/${report.required} required fields; ` +
      `${unresolvedFields.length} unresolved fields; ` +
      `${aiRequestCount()} AI requests.`
    );

  } finally {
    await browser.close().catch(() => {});
  }
}

main()
  .catch(error => {
    console.error("Application failed:", error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
