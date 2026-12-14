import type { Page } from "playwright";
import { openDropdown, dropdownOptions, closeDropdown } from "./dropdown.js";
export { openDropdown, findDropdown } from "./dropdown.js";

export type Question = {
  id: string;
  label: string;
  type: string;
  options: string[];
  required: boolean;
};

export async function extractQuestions(page: Page, skipDropdownIds: Set<string> = new Set()): Promise<Question[]> {
  console.log("Extracting Greenhouse questions...");
  const questions: Question[] = await page.evaluate(() => {
    const results: Question[] = [];
    const processed = new Set<string>();
    const form = document.getElementById("first_name")?.closest("form");
    const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input[id], textarea[id], select[id]");
    for (const field of fields) {
      const isCustom = /^question_\d+/.test(field.id);
      const id = field.id.match(/^question_\d+/)?.[0] || field.id;
      if (processed.has(id) || field.disabled || (!isCustom && form && !form.contains(field))) continue;
      const type = field instanceof HTMLTextAreaElement ? "textarea" :
        field instanceof HTMLSelectElement ? "select" : field.getAttribute("role") || field.type;
      if (["hidden", "submit", "button", "reset"].includes(type)) continue;
      const isGroup = ["checkbox", "radio"].includes(type);
      const fieldset = field.closest("fieldset");
      const container = (isGroup ? fieldset : null) || field.closest(".field") || field.parentElement?.parentElement;
      if (!container) continue;
      const visible = isGroup || type === "file" ? container : field;
      if (!visible.getClientRects().length || getComputedStyle(visible).visibility === "hidden" || visible.closest('[aria-hidden="true"]')) continue;
      let label = "";
      if (type === "file") {
        const upload = field.closest(".file-upload");
        if (upload) label = (upload.textContent || "").replace(/\s+/g, " ").trim()
          .split(/Attach|Dropbox|Google Drive|Accepted file types:/i)[0]?.trim() || "";
      }
      if (!label) {
        const element = (isGroup ? fieldset?.querySelector("legend") : null) ||
          document.querySelector(`label[for="${CSS.escape(id)}"]`) || field.labels?.[0] || container.querySelector("label");
        label = (element?.textContent || "").replace(/\s+/g, " ").trim();
      }
      if (!label) label = (field.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
      if (!label) label = (field.getAttribute("aria-labelledby") || "").split(/\s+/)
        .map(id => document.getElementById(id)?.textContent || "").join(" ").replace(/\s+/g, " ").trim();
      const options: string[] = [];
      let groupInputs: HTMLInputElement[] = [];
      if (isGroup) {
        groupInputs = Array.from(container.querySelectorAll<HTMLInputElement>(`input[type="${type}"]`)).filter(choice => {
          if (choice.disabled) return false;
          return isCustom ? choice.id.match(/^question_\d+/)?.[0] === id :
            choice === field || (!!field.name && choice.name === field.name);
        });
        if (!groupInputs.length && field instanceof HTMLInputElement) groupInputs = [field];
        for (const choice of groupInputs) {
          const text = (choice.labels?.[0]?.textContent || "").replace(/\s+/g, " ").trim();
          if (text && !options.includes(text)) options.push(text);
        }
      }
      if (field instanceof HTMLSelectElement) {
        for (const option of field.options) {
          if (option.disabled || !option.value) continue;
          const text = option.text.replace(/\s+/g, " ").trim();
          if (text && !options.includes(text)) options.push(text);
        }
      }
      const required = field.hasAttribute("required") || field.getAttribute("aria-required") === "true" ||
        groupInputs.some(choice => choice.required || choice.getAttribute("aria-required") === "true") ||
        (isGroup && container.getAttribute("aria-required") === "true") || label.includes("*");
      if (!isCustom) {
        // Optional fields are skipped, except an employer's own
        // voluntary self-identification (answered from the profile)
        if (!required && !/gender|transgender|\brace\b|ethnicit|hispanic|veteran/i.test(label)) continue;
        let filled = false;
        if (type === "combobox") {
          const control = field.closest(".select__control") || field.closest(".select");
          filled = Boolean(control?.querySelector(".select__single-value, .select__multi-value")?.textContent?.trim());
        } else if (isGroup) filled = groupInputs.some(choice => choice.checked);
        else if (type === "file" && field instanceof HTMLInputElement) filled = !!field.files?.length;
        else filled = !!field.value.trim();
        if (filled) continue;
      }
      processed.add(id);
      for (const choice of groupInputs) processed.add(choice.id);
      results.push({ id, label, type, options, required });
    }
    return results;
  });
  for (const q of questions) {
    if (q.type !== "combobox" || skipDropdownIds.has(q.id)) continue;
    try {
      const field = await openDropdown(page, q.id);
      const options = await dropdownOptions(page, field);
      await options.first().waitFor({ state: "visible", timeout: 1600 });
      q.options = [...new Set((await options.allTextContents()).map(v => v.replace(/\s+/g, " ").trim()).filter(Boolean))];
    } catch (error) {
      console.log(`Skipping option extraction: ${q.id}`, error instanceof Error ? error.message : error);
      q.options = [];
    } finally {
      await closeDropdown(page);
    }
  }
  console.log(`Extracted ${questions.length} questions.`);
  return questions;
}
