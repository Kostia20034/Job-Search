import type { Page } from "playwright";
import { readAnswers } from "./readAnswers.js";
import { selectDropdownOption } from "./dropdown.js";
import { record, type StandardReport } from "./greenhouse.js";

// A standard field (e.g. "Current company") the app could not fill
// from the profile and the user filled during review.
export type StandardOverride = { id: string; value: string };

// Current page values of the given standard fields
export async function readOverrides(page: Page, ids: string[]): Promise<StandardOverride[]> {
  if (!ids.length) return [];

  const values = await readAnswers(
    page,
    ids.map(id => ({ id, label: "", type: "text", options: [], required: true }))
  );

  return [...values].map(([id, value]) => ({ id, value }));
}

// Re-applies the user's values after the profile fill; recorded in
// the standard report so the field no longer counts as failed
export async function applyOverrides(
  page: Page,
  overrides: StandardOverride[],
  report: StandardReport
): Promise<void> {

  for (const { id, value } of overrides) {
    const field = page.locator(`[id=${JSON.stringify(id)}]`);

    if (await field.count() !== 1) continue;

    try {
      const kind = await field.evaluate(el =>
        el instanceof HTMLSelectElement ? "select" : el.getAttribute("role") === "combobox" ? "combobox" : "text"
      );

      if (kind === "select") {
        await field.selectOption({ label: value }, { timeout: 2500 });
      } else if (kind === "combobox") {
        await selectDropdownOption(page, id, value);
      } else {
        await field.fill(value, { timeout: 2500 });

        if (await field.inputValue({ timeout: 2500 }) !== value) {
          throw new Error("Value not verified");
        }
      }

      record(report, id, kind, value);
      console.log(`Restored your value for ${id}.`);

    } catch (error) {
      if (page.isClosed()) throw error;
      console.log(`Could not restore ${id}:`, error instanceof Error ? error.message : error);
    }
  }
}
