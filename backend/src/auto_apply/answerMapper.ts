
import type { Page } from "playwright";
import type { Question } from "./extractQuestions.js";
import type { AIAnswer } from "./groq.js";
import { selectDropdownOption } from "./dropdown.js";
import { existsSync } from "node:fs";
import path from "node:path";

export type MapperReport = {
  filledIds: Set<string>;
  failedIds: Set<string>;
  uploadedFiles: { id: string; value: string }[];
};

export function parseSelections(value: string): string[] {
  try {
    const parsed = JSON.parse(value);

    if (
      Array.isArray(parsed) &&
      parsed.every(item => typeof item === "string")
    ) {
      return [...new Set<string>(parsed)];
    }
  } catch {
    // Single answer
  }

  return [value];
}

async function getField(page: Page, id: string) {
  const exact = page.locator(`[id=${JSON.stringify(id)}]`);

  if (await exact.count() > 0) return exact;

  return page.locator(
    `[id=${JSON.stringify(`${id}[]`)}]`
  );
}

async function getGroupChoices(
  page: Page,
  question: Question
): Promise<string[]> {
  return page.evaluate(({ id, type }) => {
    const inputs = Array.from(
      document.querySelectorAll<HTMLInputElement>(
        `input[type="${type}"]`
      )
    ).filter(input => !input.disabled && input.id);

    if (/^question_\d+$/.test(id)) {
      return inputs
        .filter(input =>
          input.id.match(/^question_\d+/)?.[0] === id
        )
        .map(input => input.id);
    }

    const field = document.getElementById(id);

    if (!(field instanceof HTMLInputElement)) return [];

    // Lever wraps each option in its own list item, so the
    // question container is .application-question
    const container =
      field.closest("fieldset") ||
      field.closest(".field") ||
      field.closest(".application-question") ||
      field.parentElement?.parentElement;

    return inputs
      .filter(input =>
        input.id === id ||
        (
          field.name &&
          input.name === field.name &&
          container?.contains(input)
        )
      )
      .map(input => input.id);

  }, { id: question.id, type: question.type });
}

// Fill checkbox and radio selections
async function fillChoices(
  page: Page,
  question: Question,
  value: string
): Promise<void> {

  const selected = parseSelections(value);

  if (!selected.length) {
    throw new Error("No options selected");
  }

  if (question.type === "radio" && selected.length !== 1) {
    throw new Error("Radio buttons require one answer");
  }

  if (!selected.every(option => question.options.includes(option))) {
    throw new Error("Invalid selected option");
  }

  const ids = await getGroupChoices(page, question);
  const available = new Map<string, string>();

  for (const id of ids) {
    const field = await getField(page, id);

    const label = await field.evaluate(input =>
      (input as HTMLInputElement)
        .labels?.[0]?.textContent
        ?.replace(/\s+/g, " ").trim() || ""
    );

    if (!label || available.has(label)) {
      throw new Error("Missing or ambiguous option label");
    }

    available.set(label, id);
  }

  // Validate before modifying the form
  for (const option of selected) {
    if (!available.has(option)) {
      throw new Error(`Option not found: ${option}`);
    }
  }

  // Apply selections
  for (const [label, id] of available) {
    const field = await getField(page, id);

    if (selected.includes(label)) {
      await field.check({ timeout: 2500 });

    } else if (
      question.type === "checkbox" &&
      await field.isChecked({ timeout: 2500 })
    ) {
      await field.uncheck({ timeout: 2500 });
    }
  }

  // Verify selections
  for (const [label, id] of available) {
    const field = await getField(page, id);

    if (
      await field.isChecked({ timeout: 2500 }) !==
      selected.includes(label)
    ) {
      throw new Error(`Selection verification failed: ${label}`);
    }
  }

  console.log(`Verified ${selected.length} selection(s).`);
}

// Main answer mapper
export async function mapAnswers(
  page: Page,
  questions: Question[],
  answers: AIAnswer[],
  transcriptFile = "transcript.pdf"
): Promise<MapperReport> {

  const result: MapperReport = {
    filledIds: new Set(),
    failedIds: new Set(),
    uploadedFiles: []
  };

  const answerMap = new Map(
    answers.map(a => [a.id, a])
  );

  const T = 2500;

  for (const q of questions) {
    try {

      // File uploads
      if (q.type === "file") {
        const isGraduate =
          /\b(?:graduate|grad) transcript\b/i.test(q.label) &&
          !/\bundergraduate\b/i.test(q.label);

        if (!/transcript/i.test(q.label) || isGraduate) {
          continue;
        }

        if (!existsSync(transcriptFile)) {
          throw new Error("Transcript not found");
        }

        const field = await getField(page, q.id);

        await field.setInputFiles(
          path.resolve(transcriptFile),
          { timeout: 5000 }
        );

        // Greenhouse removes the input once it accepts the file and
        // shows the file name instead; reading the input then fails
        // although the transcript is attached
        const verified = await page.waitForFunction(({ id, name }) => {
          const box = document.querySelector(`[aria-labelledby="upload-label-${id}"]`);
          if (box) {
            return (box.querySelector(".file-upload__filename")?.textContent ?? "").includes(name);
          }
          const input = document.getElementById(id) as HTMLInputElement | null;
          return input?.files?.[0]?.name === name;
        }, { id: q.id, name: path.basename(transcriptFile) }, { timeout: 5000 })
          .then(() => true, () => false);

        if (!verified) {
          throw new Error("Upload not verified");
        }

        result.uploadedFiles.push({
          id: q.id,
          value: transcriptFile
        });

      } else {

        const a = answerMap.get(q.id);

        if (
          !a ||
          a.status !== "answered" ||
          typeof a.value !== "string" ||
          !a.value.trim()
        ) {
          continue;
        }

        const value = a.value;

        // Text fields
        if ([
          "text", "textarea", "email", "tel",
          "number", "url", "date", "month",
          "time", "datetime-local", "search"
        ].includes(q.type)) {

          const field = await getField(page, q.id);

          await field.fill(value, { timeout: T });

          if (await field.inputValue({ timeout: T }) !== value) {
            throw new Error("Text not verified");
          }

        // Native dropdown
        } else if (q.type === "select") {

          if (!q.options.includes(value)) {
            throw new Error("Unknown select option");
          }

          const field = await getField(page, q.id);

          await field.selectOption(
            { label: value },
            { timeout: T }
          );

          const selected = await field.evaluate(el =>
            Array.from(
              (el as HTMLSelectElement).selectedOptions
            ).map(o => o.text.replace(/\s+/g, " ").trim())
          );

          if (selected.length !== 1 || selected[0] !== value) {
            throw new Error("Select not verified");
          }

        // React dropdown
        } else if (q.type === "combobox") {

          if (!q.options.includes(value)) {
            throw new Error("Unknown dropdown option");
          }

          await selectDropdownOption(page, q.id, value);

        // Checkbox and radio
        } else if (["checkbox", "radio"].includes(q.type)) {

          await fillChoices(page, q, value);

        } else {
          throw new Error("Unsupported field type");
        }
      }

      result.filledIds.add(q.id);

    } catch (error) {

      if (page.isClosed()) throw error;

      result.failedIds.add(q.id);

      console.log(
        `Leaving ${q.id} for review:`,
        error instanceof Error ? error.message : error
      );
    }
  }

  console.log(
    `Mapper: ${result.filledIds.size} verified, ` +
    `${result.failedIds.size} failed.`
  );

  return result;
}
