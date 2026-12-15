// Fills a Lever application in the user's own browser from answers
// the app prepared. Never clicks Submit: the user reviews and submits.
// Field IDs match src/auto_apply/lever.ts (assignIds), so saved
// answers map to the same fields.

(() => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const clean = text => (text || "").replace(/\s+/g, " ").trim();

  async function waitFor(check, timeout = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const value = check();
      if (value) return value;
      await sleep(200);
    }
    return null;
  }

  // Same scheme as lever.ts: lever_<name slug>, groups get _<index>
  function assignIds() {
    const counters = new Map();
    for (const el of document.querySelectorAll("form input, form textarea, form select")) {
      const name = el.getAttribute("name");
      if (!name || el.id) continue;
      if (el instanceof HTMLInputElement && ["hidden", "submit", "button"].includes(el.type)) continue;
      const slug = "lever_" + name.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
      if (el instanceof HTMLInputElement && ["radio", "checkbox"].includes(el.type)) {
        const index = counters.get(name) ?? 0;
        counters.set(name, index + 1);
        el.id = `${slug}_${index}`;
      } else {
        el.id = slug;
      }
    }
  }

  // Sets a value the way typing would, so the page's scripts see it
  function setValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return el.value === value;
  }

  function selectOption(select, wanted) {
    const options = Array.from(select.options);
    const lower = wanted.toLowerCase();
    const exact = options.filter(o => clean(o.text).toLowerCase() === lower);
    const prefix = options.filter(o => clean(o.text).toLowerCase().startsWith(lower));
    const choice = exact.length === 1 ? exact[0] : prefix.length === 1 ? prefix[0] : null;
    if (!choice) return false;
    select.value = choice.value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return select.value === choice.value;
  }

  function optionLabel(input) {
    return clean(input.closest("label")?.textContent || input.labels?.[0]?.textContent);
  }

  function selections(value) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {}
    return [value];
  }

  // Radio and checkbox groups: tick exactly the saved options
  function fillChoices(first, value) {
    const group = Array.from(document.querySelectorAll(`form input[name="${CSS.escape(first.name)}"]`));
    const wanted = selections(value);
    if (!wanted.every(w => group.some(input => optionLabel(input) === w))) return false;
    for (const input of group) {
      const should = wanted.includes(optionLabel(input));
      if (input.checked !== should) input.click();
    }
    return group.every(input => input.checked === wanted.includes(optionLabel(input)));
  }

  async function uploadResume(resume) {
    const input = document.getElementById("resume-upload-input");
    if (!input || !resume) return false;
    const bytes = Uint8Array.from(atob(resume.base64), c => c.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], resume.name, { type: "application/pdf" }));
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    const box = input.closest(".application-question") || input.parentElement;
    const ok = await waitFor(() => /success/i.test(box?.textContent || ""), 20000);
    // Lever fills name, email and phone from the resume a moment later;
    // wait so the profile values written next are not overwritten
    await sleep(2500);
    return !!ok;
  }

  async function fillLocation(contact) {
    const input = document.getElementById("location-input");
    if (!input || !contact.city) return null;

    // Lever's resume parser may write its own location while we type,
    // so check the typed text and the stored result, and retry once
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await sleep(2000);
      if (await typeAndPickLocation(input, contact)) return true;
    }
    return false;
  }

  async function typeAndPickLocation(input, contact) {
    // Lever's autocomplete reacts to typing, not to a pasted value:
    // type the city one character at a time
    // (input events only: a "change" event clears an unselected location)
    input.focus();
    input.value = "";
    for (const ch of contact.city) {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: ch, bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keypress", { key: ch, bubbles: true }));
      input.value += ch;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keyup", { key: ch, bubbles: true }));
      await sleep(60);
    }

    // Something else changed the box while we typed
    if (input.value !== contact.city) return false;

    const items = await waitFor(() => {
      const found = Array.from(document.querySelectorAll(".dropdown-location"));
      return found.length ? found : null;
    }, 6000);
    if (!items) return false;
    const match = items.find(item => {
      const text = clean(item.textContent);
      return text.toLowerCase().startsWith(contact.city.toLowerCase() + ",") &&
        new RegExp(`\\b${contact.stateCode}\\b`).test(text) &&
        /\b(USA|United States)\b/.test(text);
    });
    if (!match) return false;

    // The dropdown reacts to a mouse press, not to click() alone
    for (const type of ["mousedown", "mouseup", "click"]) {
      match.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
    }
    await sleep(300);
    const stored = document.getElementById("selected-location")?.value || "";
    try { return JSON.parse(stored).name === clean(match.textContent); } catch { return false; }
  }

  // Optional cookie banner covers form fields; decline optional cookies
  function closeCookieBanner() {
    const banner = document.querySelector('[aria-label="cookieconsent"], .cc-window');
    if (!banner) return;
    const decline = Array.from(banner.querySelectorAll("a, button"))
      .find(b => /deny|decline|reject|necessary only/i.test(b.textContent || ""));
    decline?.click();
  }

  function showBanner(text, warn, onClick) {
    const bar = document.createElement("div");
    bar.textContent = text;
    if (onClick) { bar.style.cursor = "pointer"; bar.addEventListener("click", onClick); }
    bar.setAttribute("style",
      "position:fixed;top:0;left:0;right:0;z-index:2147483647;padding:10px 16px;" +
      `font:600 14px sans-serif;color:#fff;background:${warn ? "#b45309" : "#16a34a"};text-align:center`);
    document.body.appendChild(bar);
  }

  window.__jobHunterFill = async (data, resume) => {
    const form = await waitFor(() => document.querySelector('form input[name="name"]'));
    if (!form) return { error: "Application form not found (job closed?)" };

    closeCookieBanner();
    assignIds();

    let filled = 0;
    const failed = [];
    const count = (ok, what) => { if (ok) filled++; else failed.push(what); };

    count(await uploadResume(resume), "resume");

    const c = data.contact;
    const byName = name => document.querySelector(`form [name="${CSS.escape(name)}"]`);

    if (byName("name")) count(setValue(byName("name"), c.name), "name");
    if (byName("email")) count(setValue(byName("email"), c.email), "email");
    if (byName("phone")) count(setValue(byName("phone"), c.phone), "phone");
    if (byName("org") && c.currentCompany) count(setValue(byName("org"), c.currentCompany), "current company");

    for (const input of document.querySelectorAll('form input[name^="urls["]')) {
      const key = input.name.toLowerCase();
      const link = key.includes("linkedin") ? c.linkedin : key.includes("github") ? c.github : "";
      if (link) count(setValue(input, link), input.name);
    }

    const location = await fillLocation(c);
    if (location !== null) count(location, "location");

    // Voluntary self-identification: a dropdown on most forms, radio
    // buttons on some. Optional, so only successes are counted.
    for (const [field, value] of Object.entries(data.eeo || {})) {
      const el = byName(`eeo[${field}]`);
      if (!el || !value) continue;
      if (el instanceof HTMLSelectElement) {
        if (selectOption(el, value)) filled++;
      } else if (el instanceof HTMLInputElement && el.type === "radio") {
        const group = Array.from(document.querySelectorAll(`form input[name="${CSS.escape(el.name)}"]`));
        const lower = value.toLowerCase();
        const exact = group.filter(r => optionLabel(r).toLowerCase() === lower);
        const prefix = group.filter(r => optionLabel(r).toLowerCase().startsWith(lower));
        const choice = exact.length === 1 ? exact[0] : prefix.length === 1 ? prefix[0] : null;
        if (choice && !choice.checked) choice.click();
        if (choice?.checked) filled++;
      }
    }

    // Values the user entered for standard fields during review
    for (const { id, value } of data.overrides || []) {
      const el = document.getElementById(id);
      if (!el) continue;
      count(el instanceof HTMLSelectElement ? selectOption(el, value) : setValue(el, value), id);
    }

    for (const answer of data.answers) {
      const el = document.getElementById(answer.id);
      if (!el) { failed.push(answer.label || answer.id); continue; }
      let ok = false;
      if (el instanceof HTMLSelectElement) ok = selectOption(el, answer.value);
      else if (el instanceof HTMLInputElement && ["radio", "checkbox"].includes(el.type)) ok = fillChoices(el, answer.value);
      else ok = setValue(el, answer.value);
      count(ok, answer.label || answer.id);
    }

    // Required fields still empty: outline them for the user
    let missing = 0;
    const seen = new Set();
    const redBoxes = [];
    for (const el of document.querySelectorAll("form input, form textarea, form select")) {
      const name = el.getAttribute("name");
      if (!name || seen.has(name) || el.type === "hidden") continue;
      const box = el.closest(".application-question");
      if (!box || !box.getClientRects().length) continue;
      seen.add(name);
      const required = el.required || (box.querySelector(".application-label")?.textContent || "").includes("✱");
      if (!required) continue;
      const group = Array.from(document.querySelectorAll(`form [name="${CSS.escape(name)}"]`));
      const isFilled = group.some(g =>
        g.type === "radio" || g.type === "checkbox" ? g.checked :
        g.type === "file" ? (g.files?.length || /success/i.test(box.textContent || "")) :
        !!g.value.trim());
      if (!isFilled) {
        // Learn what the user types here (sent at Submit)
        const label = (box.querySelector(".application-label")?.textContent || "").replace(/✱/g, "").replace(/\s+/g, " ").trim();
        const choice = group[0].type === "radio" || group[0].type === "checkbox";
        window.__jobHunterCommon?.learnWhenSent([{
          label,
          type: choice ? group[0].type : el instanceof HTMLSelectElement ? "select" : el instanceof HTMLTextAreaElement ? "textarea" : "text",
          options: choice ? group.map(optionLabel) : el instanceof HTMLSelectElement ? [...el.options].map(o => o.text.trim()).filter(Boolean) : [],
          read: () => {
            const now = Array.from(document.querySelectorAll(`form [name="${CSS.escape(name)}"]`));
            if (choice) return now.filter(g => g.checked).map(optionLabel).join("; ");
            const one = now[0];
            return one instanceof HTMLSelectElement ? (one.value ? one.selectedOptions[0]?.text || "" : "") : (one?.type === "file" ? "" : one?.value || "");
          }
        }]);
        missing++;
        redBoxes.push({ box, name });
        box.style.outline = "3px solid #dc2626";
        box.style.outlineOffset = "4px";
      }
    }

    document.title = `${missing ? "✏️" : "✅"} ${document.title}`;
    showBanner(
      missing
        ? `CS Basher filled ${filled} fields. ${missing} required field(s) outlined in red need you (click here to go to the next one), then click Submit application.`
        : `CS Basher filled ${filled} fields. Check the answers and click Submit application.`,
      missing > 0,
      // The next red field still empty
      missing ? () => {
        const empty = ({ box, name }) => !Array.from(document.querySelectorAll(`form [name="${CSS.escape(name)}"]`)).some(g =>
          g.type === "radio" || g.type === "checkbox" ? g.checked : g.type === "file" ? g.files?.length || /success/i.test(box.textContent || "") : !!g.value.trim());
        const next = redBoxes.find(empty);
        if (next) window.__jobHunterCommon.goTo(next.box);
      } : null
    );

    return { filled, missing, failed };
  };
})();
