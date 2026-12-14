
import type { Page } from "playwright";

export async function verifyApplication(page: Page) {

  const fields = await page.evaluate(() => {

    const form = document
      .getElementById("first_name")
      ?.closest("form");

    const elements = document.querySelectorAll<
      HTMLInputElement |
      HTMLTextAreaElement |
      HTMLSelectElement
    >("input, textarea, select");

    const results: {
      id: string;
      label: string;
      filled: boolean;
    }[] = [];

    const processed = new Set<string>();

    for (const field of elements) {

      const customMatch =
        field.id.match(/^question_\d+/);

      const isCustom = customMatch !== null;

      const id =
        customMatch?.[0] || field.id || field.name;

      if (!id) continue;
      if (processed.has(id)) continue;

      // Ignore internal and disabled fields
      if (
        field.disabled ||
        ["hidden", "submit", "button", "reset"]
          .includes(field.type)
      ) {
        continue;
      }

      // Ignore unrelated fields outside the application form
      if (!isCustom && form && !form.contains(field)) {
        continue;
      }

      // The emailed security code (8 boxes, security-input-0..7) is
      // entered at submit time through the Telegram relay; it is never
      // a missing answer during preparation or review
      if (/^security-input-\d+$/.test(field.id)) {
        continue;
      }

      const type =
        field instanceof HTMLTextAreaElement
          ? "textarea"
          : field instanceof HTMLSelectElement
            ? "select"
            : field.getAttribute("role") || field.type;

      const isGroup =
        type === "checkbox" || type === "radio";

      const fieldset = field.closest("fieldset");

      const container =
        (isGroup ? fieldset : null) ||
        field.closest(".field") ||
        field.parentElement?.parentElement;

      // Ignore invisible or inactive fields
      const visibleElement =
        isGroup || type === "file"
          ? container || field
          : field;

      if (
        visibleElement.getClientRects().length === 0 ||
        window.getComputedStyle(visibleElement)
          .visibility === "hidden" ||
        visibleElement.closest('[aria-hidden="true"]')
      ) {
        continue;
      }

      let label = "";

      // =====================================
      // FILE INPUT LABELS
      // =====================================

      if (type === "file") {

        const uploadContainer =
          field.closest(".file-upload");

        if (uploadContainer) {

          const text = uploadContainer.textContent
            ?.replace(/\s+/g, " ")
            .trim() || "";

          label = (
            text.split(
              /Attach|Dropbox|Google Drive|Accepted file types:/i
            )[0] ?? ""
          ).trim();
        }
      }

      // =====================================
      // LABEL EXTRACTION
      // =====================================

      if (!label) {

        const legend = isGroup
          ? fieldset?.querySelector("legend")
          : null;

        const directLabel = document.querySelector(
          `label[for="${CSS.escape(id)}"]`
        );

        const labelElement =
          legend ||
          directLabel ||
          field.labels?.[0] ||
          container?.querySelector("label");

        label = (
          labelElement?.textContent || ""
        ).replace(/\s+/g, " ").trim();

        if (!label) {

          label =
            field.getAttribute("aria-label") || "";
        }

        if (!label) {

          const labelledBy =
            field.getAttribute("aria-labelledby");

          if (labelledBy) {

            label = labelledBy
              .split(/\s+/)
              .map(id =>
                document.getElementById(id)
                  ?.textContent || ""
              )
              .join(" ")
              .replace(/\s+/g, " ")
              .trim();
          }
        }
      }

      let choices: HTMLInputElement[] = [];

      // =====================================
      // CHECKBOX AND RADIO GROUPS
      // =====================================

      if (isGroup) {

        choices = Array.from(
          document.querySelectorAll<HTMLInputElement>(
            `input[type="${type}"]`
          )
        ).filter(input => {

          if (input.disabled) return false;

          // Custom Greenhouse group
          if (isCustom) {

            return input.id
              .match(/^question_\d+/)?.[0] === id;
          }

          // Standard checkbox or radio group
          if (input === field) {
            return true;
          }

          return Boolean(
            container?.contains(input) &&
            field.name &&
            input.name === field.name
          );
        });
      }

      // =====================================
      // REQUIRED FIELD DETECTION
      // =====================================

      const required =
        field.hasAttribute("required") ||

        field.getAttribute("aria-required") === "true" ||

        choices.some(choice =>
          choice.required ||
          choice.getAttribute("aria-required") === "true"
        ) ||

        (
          isGroup &&
          container?.getAttribute("aria-required") === "true"
        ) ||

        label.includes("*");

      if (!required) continue;

      let filled = false;

      // =====================================
      // CHECKBOXES AND RADIO BUTTONS
      // =====================================

      if (isGroup) {

        filled = choices.some(choice => choice.checked);

        for (const choice of choices) {

          if (choice.id) {
            processed.add(choice.id);
          }
        }
      }

      // =====================================
      // REACT DROPDOWNS
      // =====================================

      else if (type === "combobox") {

        const control =
          field.closest(".select__control") ||
          field.closest(".select");

        const selected = control?.querySelector(
          ".select__single-value, .select__multi-value"
        );

        filled = Boolean(
          selected?.textContent?.trim()
        );
      }

      // =====================================
      // NATIVE SELECT ELEMENTS
      // =====================================

      else if (field instanceof HTMLSelectElement) {

        filled = Array.from(
          field.selectedOptions
        ).some(option =>
          !option.disabled &&
          option.value.trim() !== ""
        );
      }

      // =====================================
      // FILE UPLOADS
      // =====================================

      else if (
        type === "file" &&
        field instanceof HTMLInputElement
      ) {

        // Greenhouse may clear the input after accepting a file and
        // show its name instead
        filled =
          (field.files?.length ?? 0) > 0 ||
          Boolean(field.closest(".file-upload")
            ?.querySelector(".file-upload__filename")
            ?.textContent?.trim());
      }

      // =====================================
      // REGULAR INPUTS
      // =====================================

      else {

        filled = field.value.trim() !== "";
      }

      processed.add(id);

      results.push({
        id,
        label: label || id,
        filled
      });
    }

    return results;
  });

  const required = fields.length;

  const filled = fields.filter(
    field => field.filled
  ).length;

  const missing = fields.filter(
    field => !field.filled
  );

  const ready =
    required > 0 &&
    missing.length === 0;

  console.log(
    "\n========== APPLICATION VALIDATION =========="
  );

  console.log("Required fields:", required);
  console.log("Filled fields:  ", filled);
  console.log("Missing fields: ", missing.length);

  if (missing.length > 0) {

    console.log("\nMissing required fields:");

    for (const field of missing) {

      console.log(
        `- ${field.id}: ${field.label}`
      );
    }
  }

  console.log("\nReady:", ready ? "YES" : "NO");

  console.log(
    "============================================"
  );

  return {
    required,
    filled,
    missing,
    ready
  };
}
