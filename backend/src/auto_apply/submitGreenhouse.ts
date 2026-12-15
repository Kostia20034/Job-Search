import type { Page } from "playwright";

const CONFIRMATION_TEXT =
  /thank you for (?:applying|your application)|application (?:has been )?(?:submitted|received)|we(?:'ve| have) received your application/i;

// After success Greenhouse shows /confirmation, Lever /thanks,
// and both show a confirmation message
export async function isSubmissionConfirmed(page: Page): Promise<boolean> {
  if (page.isClosed()) return false;

  if (/\/(?:confirmation|thanks)\/?$/i.test(new URL(page.url()).pathname)) {
    return true;
  }

  return page.getByText(CONFIRMATION_TEXT).first()
    .isVisible()
    .catch(() => false);
}

export type Blocker = { kind: "captcha" | "code"; reason: string };

// Something only a person may complete. Never bypassed: a CAPTCHA
// stops the submission, and an email code is asked from the user.
export async function findSubmissionBlocker(
  page: Page
): Promise<Blocker | null> {

  const challenge = page.locator(
    'iframe[src*="recaptcha/api2/bframe"], iframe[src*="hcaptcha.com"][src*="challenge"], iframe[title*="challenge" i]'
  );

  if (page.isClosed()) return null;

  for (const frame of await challenge.all().catch(() => [])) {
    if (await frame.isVisible().catch(() => false)) {
      return { kind: "captcha", reason: "CAPTCHA challenge shown" };
    }
  }

  const code = page.getByText(
    /security code|verification code|code (?:was )?sent to your email/i
  ).first();

  if (await code.isVisible().catch(() => false)) {
    return { kind: "code", reason: "Email verification code required" };
  }

  return null;
}

// Types the emailed code into the code field. Handles a single
// input and a row of one-character boxes. Returns false if no
// field was found or the typed value could not be verified.
async function enterCode(page: Page, code: string): Promise<boolean> {
  // Mark the code field(s). No named helper functions inside
  // evaluate: the TypeScript runner wraps them in a helper that
  // does not exist in the browser.
  const count: number = await page.evaluate(() => {
    for (const old of document.querySelectorAll("[data-job-hunter-code]")) {
      old.removeAttribute("data-job-hunter-code");
    }

    const inputs = Array.from(document.querySelectorAll<HTMLInputElement>(
      'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"])'
    )).filter(input =>
      !input.disabled &&
      input.getClientRects().length > 0 &&
      getComputedStyle(input).visibility !== "hidden"
    );

    const named = inputs.filter(input =>
      /code|security|otp|verification/i.test([
        input.id, input.name,
        input.getAttribute("aria-label"),
        input.placeholder,
        input.autocomplete,
        input.labels?.[0]?.textContent
      ].join(" "))
    );

    const boxes = inputs.filter(input => input.maxLength === 1);

    // Greenhouse: one box per character, security-input-0 .. -7
    const greenhouseBoxes = inputs
      .filter(input => /^security-input-\d+$/.test(input.id))
      .sort((a, b) => Number(a.id.split("-").pop()) - Number(b.id.split("-").pop()));

    const chosen =
      greenhouseBoxes.length >= 4 ? greenhouseBoxes :
      boxes.length >= 4 ? boxes :
      named.slice(0, 1);

    chosen.forEach((input, index) =>
      input.setAttribute("data-job-hunter-code", String(index))
    );

    return chosen.length;
  });

  if (!count) return false;

  const fields = page.locator("[data-job-hunter-code]");

  const typed = async () =>
    (await fields.evaluateAll(els =>
      els.map(el => (el as HTMLInputElement).value).join("")
    )).replace(/\s/g, "").toUpperCase() === code.toUpperCase();

  // Typing works for one input and for auto-advancing boxes
  await fields.first().click({ timeout: 3000 });
  await page.keyboard.type(code, { delay: 40 });

  if (await typed()) return true;

  // Boxes that do not auto-advance: fill each one
  if (count === code.length) {
    for (let i = 0; i < count; i++) {
      await fields.nth(i).fill(code[i]!, { timeout: 3000 });
    }
  } else {
    await fields.first().fill(code, { timeout: 3000 });
  }

  return typed();
}

export type SubmitResult =
  | { state: "submitted" }
  | { state: "blocked"; reason: string }
  | { state: "unconfirmed"; reason: string };

const SUBMIT_BUTTON = /^\s*(?:submit(?: application)?|verify|confirm)\s*$/i;

// How long the user has to solve a CAPTCHA in the visible browser
const HUMAN_WAIT_MS = 5 * 60 * 1000;

// Clicks submit and waits for confirmation. onClick runs right
// before the first click so the caller can record that a
// submission may have happened. requestCode asks the user for an
// emailed verification code (at most two attempts). notifyHuman
// tells the user to solve a CAPTCHA themselves in the browser;
// the app never solves or bypasses it.
export async function submitForm(
  page: Page,
  onClick: () => Promise<void>,
  requestCode?: (attempt: "first" | "retry") => Promise<string | null>,
  notifyHuman?: (reason: string) => void
): Promise<SubmitResult> {

  const before = await findSubmissionBlocker(page);

  if (before) return { state: "blocked", reason: before.reason };

  const button = page.getByRole("button", {
    name: /^\s*submit(?: application)?\s*$/i
  });

  if (await button.count() !== 1) {
    return { state: "blocked", reason: "Submit button not found" };
  }

  await onClick();

  await button.click({ timeout: 5000 });

  let attempts = 0;
  let codeEnteredAt = 0;
  let captchaShown = false;
  let deadline = Date.now() + 30000;

  while (Date.now() < deadline) {
    // Closed by the user (or crashed) before a confirmation showed
    if (page.isClosed()) {
      return {
        state: "unconfirmed",
        reason: captchaShown
          ? "Browser window was closed while waiting for the CAPTCHA"
          : "Browser window was closed before a confirmation appeared"
      };
    }

    if (await isSubmissionConfirmed(page)) {
      return { state: "submitted" };
    }

    const blocker = await findSubmissionBlocker(page);

    if (blocker?.kind === "captcha") {
      if (!notifyHuman) {
        return { state: "unconfirmed", reason: blocker.reason };
      }

      // Ask once, then keep waiting for the user to solve it
      if (!captchaShown) {
        captchaShown = true;
        notifyHuman(blocker.reason);
        deadline = Date.now() + HUMAN_WAIT_MS;
      }
    }

    // Give Greenhouse time to accept an entered code before
    // treating the still-visible prompt as a rejection
    const waitingOnCode =
      codeEnteredAt > 0 && Date.now() - codeEnteredAt < 15000;

    if (blocker?.kind === "code" && !waitingOnCode) {
      // Without an entered code, Greenhouse has not accepted the
      // application, so the bot may let the user try again later.
      const stop = (reason: string): SubmitResult =>
        codeEnteredAt
          ? { state: "unconfirmed", reason }
          : { state: "blocked", reason };

      if (!requestCode) return stop(blocker.reason);
      if (attempts >= 2) return stop("Verification code was not accepted");

      attempts++;

      const code = await requestCode(attempts === 1 ? "first" : "retry");

      if (!code) return stop("No verification code received");

      if (!await enterCode(page, code)) {
        return stop("Could not find or fill the verification code field");
      }

      codeEnteredAt = Date.now();

      // Some forms submit on their own once the code is complete
      const confirm = page.getByRole("button", { name: SUBMIT_BUTTON });

      if (await confirm.count() === 1) {
        await confirm.click({ timeout: 5000 }).catch(() => {});
      }

      deadline = Date.now() + 30000;
    }

    await page.waitForTimeout(1000).catch(() => {});
  }

  // An unsolved CAPTCHA means the form was never sent
  if (captchaShown && (await findSubmissionBlocker(page))?.kind === "captcha") {
    return { state: "blocked", reason: "CAPTCHA was not solved in time" };
  }

  const errors = await page.locator(
    '[aria-invalid="true"], .error-message, .helper-text--error'
  ).count().catch(() => 0);

  return {
    state: "unconfirmed",
    reason: errors
      ? `Form shows ${errors} validation error(s) after submit`
      : "No confirmation within 30 seconds"
  };
}

export type ReviewOutcome = "done" | "submit" | "closed" | "submitted" | "timeout";

// Shows floating "Save & submit" and "Save only" buttons and waits
// until the user clicks one ("submit" / "done"), closes the
// browser, or submits the form.
export async function waitForReviewDone(
  page: Page,
  timeoutMs = 30 * 60 * 1000
): Promise<ReviewOutcome> {

  let clicked: "done" | "submit" | null = null;

  await page.exposeFunction("__jobHunterReviewDone", (mode: string) => {
    clicked = mode === "submit" ? "submit" : "done";
  });

  function addButton(): void {
    if (!document.body) {
      document.addEventListener("DOMContentLoaded", () => addButton());
      return;
    }

    if (document.getElementById("__job-hunter-done")) return;

    const SUBMIT_TEXT = "🚀 Save & submit";
    const SAVE_TEXT = "💾 Save only (submit later)";

    const button = document.createElement("button");

    button.id = "__job-hunter-done";
    button.type = "button";
    button.textContent = SUBMIT_TEXT;
    button.setAttribute(
      "style",
      "position:fixed;top:12px;right:12px;z-index:2147483647;" +
      "padding:12px 18px;font:600 15px sans-serif;color:#fff;" +
      "background:#16a34a;border:0;border-radius:8px;" +
      "box-shadow:0 2px 10px rgba(0,0,0,.3);cursor:pointer"
    );

    const saveOnly = document.createElement("button");

    saveOnly.type = "button";
    saveOnly.textContent = SAVE_TEXT;
    saveOnly.setAttribute(
      "style",
      "position:fixed;top:64px;right:12px;z-index:2147483647;" +
      "padding:8px 14px;font:600 13px sans-serif;color:#fff;" +
      "background:#4b5563;border:0;border-radius:8px;" +
      "box-shadow:0 2px 10px rgba(0,0,0,.3);cursor:pointer"
    );

    // Required uploads and text fields that are still empty
    const list = document.createElement("div");

    list.id = "__job-hunter-missing";
    list.setAttribute(
      "style",
      "position:fixed;top:108px;right:12px;z-index:2147483647;max-width:320px;" +
      "padding:10px 14px;font:500 13px sans-serif;color:#fff;" +
      "background:#dc2626;border-radius:8px;white-space:pre-line;" +
      "box-shadow:0 2px 10px rgba(0,0,0,.3);display:none;cursor:pointer"
    );
    list.title = "Click a line to go to that field";

    let missing: string[] = [];
    let warned = false;

    // Outlines empty required fields in red and lists them; each line
    // of the list (and its heading) jumps to the field (GitHub issue
    // #2). Text, file and native select fields block "Save & submit";
    // dropdowns and checkbox groups are shown too but do not block it
    // (their value may not show reliably; the app checks every
    // required field again before sending).
    // No named helper functions here: the TypeScript runner wraps
    // them in a helper that does not exist in the browser.
    setInterval(() => {
      const found: string[] = [];
      const shown: { label: string; box: HTMLElement }[] = [];

      const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
        'input[type="file"], input[type="text"], input[type="email"], input[type="tel"], input[type="url"], input:not([type]), textarea, select'
      );

      for (const field of Array.from(fields)) {
        const isFile = field instanceof HTMLInputElement && field.type === "file";
        const box = (isFile
          ? field.closest(".file-upload") || field.closest(".field") || field.parentElement?.parentElement
          : field) as HTMLElement | null;

        if (!box || box.getClientRects().length === 0 || field.getAttribute("role") === "combobox") {
          continue;
        }

        // A dropdown's invisible "required" helper input: the dropdown
        // itself is checked below. Counted as a field, it blocked "Save &
        // submit" with red fields no one could see (GitHub issue #2).
        if (!field.id && (/requiredInput/i.test(field.className) || field.closest('[class*="select"]'))) {
          continue;
        }

        // Greenhouse uploads: the label and the required mark are on
        // the upload group; the input's own label is just "Attach"
        const labelText = (
          (isFile ? box.querySelector(".upload-label")?.textContent : "") ||
          document.querySelector(`label[for="${CSS.escape(field.id)}"]`)?.textContent ||
          field.getAttribute("aria-label") ||
          (isFile ? box.textContent?.split(/Attach|Dropbox|Google Drive|Accepted file types:/i)[0] : "") ||
          ""
        ).replace(/\s+/g, " ").trim();

        const required =
          field.required ||
          field.getAttribute("aria-required") === "true" ||
          (isFile && box.getAttribute("aria-required") === "true") ||
          /\*\s*$/.test(labelText);

        const filled = isFile
          ? ((field as HTMLInputElement).files?.length ?? 0) > 0 ||
            Boolean(box.querySelector(".file-upload__filename")?.textContent?.trim())
          : field.value.trim() !== "";

        const empty = required && !filled;

        box.style.outline = empty ? "3px solid #dc2626" : "";
        box.style.outlineOffset = empty ? "2px" : "";

        if (empty) {
          found.push(`${isFile ? "📎 " : ""}${labelText.replace(/\s*\*$/, "") || field.id || "Unnamed field"}`);
          shown.push({ label: found[found.length - 1]!, box });
        }
      }

      // Dropdowns: the chosen value shows inside the control
      for (const field of Array.from(document.querySelectorAll<HTMLInputElement>('input[role="combobox"]'))) {
        const box = (field.closest(".select") || field.closest(".select__container") || field.parentElement?.parentElement) as HTMLElement | null;
        if (!box || box.getClientRects().length === 0) continue;
        const labelText = (document.querySelector(`label[for="${CSS.escape(field.id)}"]`)?.textContent ||
          field.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
        const required = field.required || field.getAttribute("aria-required") === "true" || /\*\s*$/.test(labelText);
        const control = field.closest(".select__control") || box;
        const empty = required && !control.querySelector(".select__single-value, .select__multi-value");
        box.style.outline = empty ? "3px solid #dc2626" : "";
        box.style.outlineOffset = empty ? "2px" : "";
        if (empty) shown.push({ label: `▾ ${labelText.replace(/\s*\*$/, "") || field.id}`, box });
      }

      // Checkbox groups: required and nothing ticked
      for (const group of Array.from(document.querySelectorAll<HTMLElement>("fieldset"))) {
        const boxes = Array.from(group.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
        if (!boxes.length || group.getClientRects().length === 0) continue;
        const legend = (group.querySelector("legend")?.textContent || "").replace(/\s+/g, " ").trim();
        const required = boxes.some(b => b.required || b.getAttribute("aria-required") === "true") || /\*\s*$/.test(legend);
        const empty = required && !boxes.some(b => b.checked);
        group.style.outline = empty ? "3px solid #dc2626" : "";
        group.style.outlineOffset = empty ? "2px" : "";
        if (empty) shown.push({ label: `☐ ${legend.replace(/\s*\*$/, "") || "Checkboxes"}`, box: group });
      }

      missing = found;

      // Drawn again only when the list changes (keeps clicks working)
      const key = shown.map(s => s.label).join("\n");
      list.style.display = shown.length ? "block" : "none";
      if (list.dataset.key !== key) {
        list.dataset.key = key;
        list.textContent = "";
        const lines = [{ label: `Still empty (${shown.length}): click to go there ↓`, box: shown[0]?.box }, ...shown];
        for (const item of lines) {
          const line = document.createElement("div");
          line.textContent = item.label;
          line.style.cssText = "text-decoration:underline;text-underline-offset:2px;padding:1px 0";
          const target = item.box;
          line.addEventListener("click", () => {
            if (!target?.isConnected) return;
            target.scrollIntoView({ behavior: "smooth", block: "center" });
            const input = target.matches("input, textarea, select") ? target
              : target.querySelector<HTMLElement>('input:not([type="hidden"]), textarea, select');
            input?.focus({ preventScroll: true });
          });
          list.append(line);
        }
      }

      if (!found.length && warned) {
        warned = false;
        button.textContent = SUBMIT_TEXT;
        saveOnly.textContent = SAVE_TEXT;
      }
    }, 1500);

    const done = (window as unknown as { __jobHunterReviewDone: (mode: string) => void })
      .__jobHunterReviewDone;

    // Submitting needs every required field
    button.addEventListener("click", () => {
      if (missing.length) {
        warned = true;
        button.textContent = `⚠️ Fill the ${missing.length} red field(s) first`;
        return;
      }

      button.textContent = "Saving and submitting…";
      saveOnly.remove();
      done("submit");
    });

    // First click with empty required fields only warns
    saveOnly.addEventListener("click", () => {
      if (missing.length && !warned) {
        warned = true;
        saveOnly.textContent = `⚠️ ${missing.length} required empty — click again to save anyway`;
        return;
      }

      saveOnly.textContent = "Saving…";
      button.remove();
      done("done");
    });

    // Outside the application form so it is never submitted
    document.body.appendChild(button);
    document.body.appendChild(saveOnly);
    document.body.appendChild(list);
  }

  await page.addInitScript(addButton);
  await page.evaluate(addButton);

  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (page.isClosed()) return "closed";
    if (clicked) return clicked;

    if (await isSubmissionConfirmed(page).catch(() => false)) {
      return "submitted";
    }

    await page.waitForTimeout(1000).catch(() => {});
  }

  return "timeout";
}
