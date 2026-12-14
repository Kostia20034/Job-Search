import type { Page } from "playwright";
import type { Question } from "./extractQuestions.js";

// Read the values currently shown on the page for each question.
// Checkbox groups and multi-selects are returned as JSON arrays,
// matching parseSelections(). Empty fields are omitted.
export async function readAnswers(
  page: Page,
  questions: Question[]
): Promise<Map<string, string>> {

  const fields = questions
    .filter(q => q.type !== "file")
    .map(q => ({ id: q.id, type: q.type }));

  const values: [string, string][] = await page.evaluate(fields => {
    // No named helper functions here: the TypeScript runner wraps
    // them in a helper that does not exist inside the browser.
    const results: [string, string][] = [];

    for (const { id, type } of fields) {
      const field =
        document.getElementById(id) ||
        document.getElementById(`${id}[]`);

      let value = "";

      if (type === "checkbox" || type === "radio") {
        const name = field instanceof HTMLInputElement ? field.name : "";

        const checked = Array.from(
          document.querySelectorAll<HTMLInputElement>(`input[type="${type}"]`)
        ).filter(input =>
          input.checked && (
            input.id === id ||
            input.id.match(/^question_\d+/)?.[0] === id ||
            (!!name && input.name === name)
          )
        ).map(input => (input.labels?.[0]?.textContent || "").replace(/\s+/g, " ").trim())
          .filter(Boolean);

        value = type === "checkbox"
          ? (checked.length ? JSON.stringify(checked) : "")
          : checked[0] || "";

      } else if (field?.getAttribute("role") === "combobox") {
        const control =
          field.closest(".select__control") || field.closest(".select");

        const selected = Array.from(control?.querySelectorAll(
          ".select__single-value, .select__multi-value__label"
        ) || []).map(el => (el.textContent || "").replace(/\s+/g, " ").trim()).filter(Boolean);

        value = selected.length > 1
          ? JSON.stringify(selected)
          : selected[0] || "";

      } else if (field instanceof HTMLSelectElement) {
        value = field.value
          ? (field.selectedOptions[0]?.textContent || "").replace(/\s+/g, " ").trim()
          : "";

      } else if (
        field instanceof HTMLInputElement ||
        field instanceof HTMLTextAreaElement
      ) {
        value = field.value.trim();
      }

      if (value) results.push([id, value]);
    }

    return results;
  }, fields);

  return new Map(values);
}
