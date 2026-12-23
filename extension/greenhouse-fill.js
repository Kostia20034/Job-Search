/*
 * Filling Greenhouse forms
 *
 * In plain words: Greenhouse is a website many companies use for applications. This script fills
 * in what the app saved for the job. The user checks it and presses Submit.
 */

// Fills a Greenhouse application in the user's own browser from what
// the app prepared: on job-boards.greenhouse.io, and inside a company's
// own careers page that shows Greenhouse's form in a frame (the
// script runs in that frame). Only when the app prepared this job (any
// other is filled on the user's "Fill this page", page-fill.js);
// fills empty fields only; never clicks Submit. After the user's
// Submit, Greenhouse's thanks is reported so the app records it.
// Field IDs are Greenhouse's own, the same the app saved.

(async () => {
  if (window.__jhGreenhouse) return;
  // Read by page-fill.js, which waits while this is "working"
  window.__jhGreenhouse = "working";
  const { send, sleep, visible, text, fillText, pickBest, uploadFile, learnWhenSent, goTo } =
    window.__jobHunterCommon;

  // Messages that mean "your application was sent"
  const THANKS =
    /thank you for (?:applying|your application)|application (?:has been )?(?:submitted|received)|we(?:'ve| have) received your application/i;
  // The confirmation page, or the thanks text once the form is gone
  // (a job description may say "thank you for applying" too)
  const isThanks = () =>
    /\/confirmation\/?$/i.test(location.pathname) ||
    (!document.getElementById("first_name") &&
      !document.querySelector('input[type="file"]') &&
      THANKS.test(document.body?.innerText || ""));

  // The confirmation page itself (by its address only: before the form
  // has drawn, a description saying "thank you for applying" must not
  // count; the thanks text is checked only after the form was seen)
  if (/\/confirmation\/?$/i.test(location.pathname)) {
    send({ type: "gh-submitted", url: location.href });
    window.__jhGreenhouse = "none";
    return;
  }

  // Checks again and again until something is found or the time is up
  const waitFor = async (check, ms) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) {
      const found = check();
      if (found) return found;
    }
    return null;
  };

  const form = await waitFor(
    () =>
      document.getElementById("first_name") ||
      document.querySelector("#application-form, form#application_form"),
    15000
  );
  if (!form) {
    window.__jhGreenhouse = "none";
    return;
  }
  // The form is drawn on the server first; clicks before the page's
  // own code takes it over are lost. Wait until it does (React marks
  // its elements), at most 10 more seconds.
  await waitFor(
    () => Object.keys(document.getElementById("first_name") || {}).some(k => k.startsWith("__react")),
    10000
  );
  await sleep(300);

  const data = await send({ type: "gh-data", url: location.href });
  // The thanks after the user's Submit (Greenhouse may show it without
  // loading a new page)
  const onThanks = then => {
    const watch = setInterval(() => {
      if (!isThanks()) return;
      clearInterval(watch);
      send({ type: "gh-submitted", url: location.href });
      then?.();
    }, 2000);
  };
  // Not prepared by the app: the page is left alone until the user
  // presses "Fill this page"; only then its thanks means something
  if (!data || data.none || data.error || !Array.isArray(data.fields)) {
    window.__jhGreenhouse = "none";
    const started = setInterval(() => {
      if (!window.__jobHunterPage) return;
      clearInterval(started);
      onThanks();
    }, 1000);
    return;
  }

  // A field by its name in the page
  const byId = id => document.getElementById(id) || document.getElementById(`${id}[]`);

  // react-select: the input has role="combobox"; the chosen value
  // shows in .select__single-value / .select__multi-value__label
  const chosen = input => {
    const control =
      input.closest(".select__control") || input.closest(".select") || input.parentElement?.parentElement;
    return [...(control?.querySelectorAll(".select__single-value, .select__multi-value__label") || [])]
      .map(text)
      .filter(Boolean);
  };
  // The options a list shows now
  const optionsOf = input => {
    const listId = input.getAttribute("aria-controls") || input.getAttribute("aria-owns");
    const list = listId ? document.getElementById(listId) : null;
    return [...(list || document).querySelectorAll('[role="option"]')].filter(visible);
  };
  // Presses the mouse button on something, step by step like a real click
  const press = el => {
    for (const type of ["mouseover", "mousemove", "mousedown", "mouseup", "click"]) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
    }
  };
  // Types in a search field
  const typeInto = (input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  // Closes a list
  const close = input => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    input.blur();
  };

  // Search words: "United States +1" → "United States"; a location
  // → its city ("Chicago, Illinois, United States" → "Chicago")
  const searchFor = (id, value) =>
    id === "candidate-location" ? value.split(",")[0].trim() : value.replace(/\s+\+\d{1,4}$/, "");

  // Opens a list, searches for the answer and picks it
  async function chooseOption(input, id, value) {
    if (chosen(input).length) return true;
    input.focus();
    press(input.closest(".select__control") || input);
    let options =
      (await waitFor(() => {
        const o = optionsOf(input);
        return o.length ? o : null;
      }, 1500)) || [];
    let option =
      options.find(o => text(o) === value) ||
      options.find(o => text(o).toLowerCase() === value.toLowerCase());
    if (!option) {
      typeInto(input, searchFor(id, value));
      // Location suggestions come from a search service: give it time
      options =
        (await waitFor(
          () => {
            const o = optionsOf(input);
            return o.length ? o : null;
          },
          id === "candidate-location" ? 6000 : 2500
        )) || [];
      option = options.find(o => text(o) === value) || pickBest(options, value);
    }
    if (!option) {
      close(input);
      return false;
    }
    press(option);
    await sleep(250);
    const ok = chosen(input).length > 0;
    if (!ok) close(input);
    return ok;
  }

  // Checkbox groups: question_123 → inputs question_123[]…; the value
  // is one label or a JSON list of labels
  function fillChecks(id, value) {
    let wanted;
    try {
      wanted = JSON.parse(value);
    } catch {
      wanted = [value];
    }
    if (!Array.isArray(wanted)) wanted = [String(value)];
    const boxes = [...document.querySelectorAll('input[type="checkbox"]')].filter(
      i => i.id === id || i.id.startsWith(`${id}[`) || i.id.match(/^question_\d+/)?.[0] === id
    );
    const label = i => text(i.labels?.[0]);
    if (!boxes.length || !wanted.every(w => boxes.some(b => label(b) === w))) return false;
    if (boxes.some(b => b.checked)) return true;
    for (const b of boxes) if (wanted.includes(label(b))) b.click();
    return boxes.every(b => b.checked === wanted.includes(label(b)));
  }

  let filled = 0;
  const failed = [];
  // Keeps score of what worked and what didn't
  const count = (ok, what) => {
    if (ok) filled++;
    else if (ok === false) failed.push(what);
  };

  // Files first: Greenhouse may read the resume
  const resumeInput = byId("resume");
  if (resumeInput?.type === "file" && !resumeInput.files?.length) {
    const resume = await send({ type: "pg-resume" });
    if (resume?.base64) {
      uploadFile(resumeInput, resume);
      count(true, "resume");
      await sleep(800);
    }
  }
  const letterInput = byId("cover_letter");
  if (letterInput?.type === "file" && !letterInput.files?.length && data.coverLetter?.base64) {
    uploadFile(letterInput, data.coverLetter);
    count(true, "cover letter");
  }

  for (const field of data.fields) {
    const what = field.label || field.id;
    // Checkbox groups: the inputs are question_123[]_<option>
    if (field.type === "checkbox") {
      count(fillChecks(field.id, field.value), what);
      continue;
    }
    const el = byId(field.id);
    if (!el) continue;
    if (el.getAttribute("role") === "combobox") count(await chooseOption(el, field.id, field.value), what);
    else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (el.value.trim()) continue;
      fillText(el, field.value);
      // Phone fields reformat what was typed: filled is enough
      count(!!el.value.trim(), what);
    }
  }

  // Required fields still empty: outlined, and what the user types
  // there is learned when they press Submit
  const labelFor = el =>
    text(
      document.querySelector(`label[for="${CSS.escape(el.id)}"]`) ||
        el.closest(".field-wrapper, .select__container, fieldset")?.querySelector("label, legend")
    )
      .replace(/\*\s*$/, "")
      .trim();
  // True when a field has no answer yet
  const isEmpty = el =>
    el.getAttribute("role") === "combobox"
      ? !chosen(el).length
      : el.type === "file"
        ? !el.files?.length
        : !el.value.trim();
  let missing = 0;
  const seen = new Set();
  const redBoxes = [];
  for (const el of document.querySelectorAll(
    'input[aria-required="true"], textarea[aria-required="true"], input[required], textarea[required]'
  )) {
    if (!el.id || seen.has(el.id) || el.type === "hidden" || el.type === "checkbox" || el.type === "radio")
      continue;
    seen.add(el.id);
    if (!isEmpty(el)) continue;
    missing++;
    const box = el.closest(".field-wrapper, .select__container, .file-upload, fieldset") || el.parentElement;
    if (box) {
      box.style.outline = "3px solid #dc2626";
      box.style.outlineOffset = "4px";
      redBoxes.push({ box, el });
    }
    const label = labelFor(el);
    if (label && el.type !== "file") {
      learnWhenSent([
        {
          label,
          type:
            el.getAttribute("role") === "combobox"
              ? "select"
              : el instanceof HTMLTextAreaElement
                ? "textarea"
                : "text",
          options: [],
          read: () => (el.getAttribute("role") === "combobox" ? chosen(el).join("; ") : el.value)
        }
      ]);
    }
  }

  const bar = document.createElement("div");
  bar.textContent = missing
    ? `CS Basher filled ${filled} fields for ${data.company}. ${missing} required field(s) outlined in red need you (click here to go to the next one), then click Submit application.`
    : `CS Basher filled ${filled} fields for ${data.company}. Check the answers and click Submit application.`;
  bar.setAttribute(
    "style",
    "position:sticky;top:0;z-index:2147483647;padding:10px 16px;font:600 14px system-ui,sans-serif;color:#fff;" +
      `background:${missing ? "#b45309" : "#16a34a"};text-align:center`
  );
  document.body.prepend(bar);
  // Click: the next red field that is still empty
  if (missing) {
    bar.style.cursor = "pointer";
    bar.addEventListener("click", () => {
      const next = redBoxes.find(r => r.box.isConnected && isEmpty(r.el));
      if (next) goTo(next.box);
    });
  }
  if (failed.length) console.log("CS Basher could not fill:", failed);

  onThanks(() => {
    bar.textContent = "🎉 Sent. CS Basher recorded it as submitted.";
    bar.style.background = "#16a34a";
  });
  // A red outline goes once its field is filled
  setInterval(() => {
    for (const r of redBoxes) if (!isEmpty(r.el)) r.box.style.outline = "";
  }, 2000);
  window.__jhGreenhouse = "done";
})();
