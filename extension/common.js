/*
 * The shared toolbox for filling forms
 *
 * In plain words: every website builds its forms differently. This file holds the skills all
 * fillers share: reading a question, typing text, choosing from a list and ticking a box, in a way
 * the website accepts.
 */

// Shared by the Workday script (workday-fill.js) and the general
// page filler (page-fill.js): messaging, reading and filling fields,
// and matching options. Loaded first into the same content-script
// world; everything is on window.__jobHunterCommon.

(function helpers() {
  // Already on the page: kept, unless it is another version. Chrome puts
  // this file on Greenhouse and Workday pages as it was when the extension
  // was loaded, but reads page-fill.js fresh on each click.
  const code = helpers.toString();
  if (window.__jobHunterCommon?.code === code) return;

  // Asks the extension's background script for something and waits for the answer
  const send = message =>
    new Promise(resolve =>
      chrome.runtime.sendMessage(message, response =>
        resolve(response || { error: "No response from the extension" })
      )
    );

  // Waits for a number of milliseconds
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  // True when the user can see the element
  const visible = el =>
    !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  // The readable text of an element, on one line
  const text = el => (el?.innerText || el?.textContent || "").replace(/\s+/g, " ").trim();
  // Puts text in a field and tells the page about it, as if the user had typed it
  function setValue(input, value) {
    const proto =
      input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    input.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
    input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  }

  const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

  // "April 2023", "04/2023", "2023-04" or "04/15/2023" in the format a
  // month or date input needs (yyyy-MM, yyyy-MM-dd); null if unclear
  function dateInputValue(type, value) {
    const v = String(value).trim();
    let year, month, day;
    let m;
    if ((m = v.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/))) [, year, month, day] = m;
    else if ((m = v.match(/^(\d{1,2})\/(?:(\d{1,2})\/)?(\d{4})$/))) [, month, day, year] = m;
    else if ((m = v.match(/^([a-z]{3})[a-z]*\.?\s+(?:(\d{1,2}),?\s+)?(\d{4})$/i))) {
      month = MONTH_NAMES.indexOf(m[1].toLowerCase()) + 1 || null;
      [day, year] = [m[2], m[3]];
    }
    if (!year || !month || month > 12) return null;
    const ym = `${year}-${String(month).padStart(2, "0")}`;
    if (type === "month") return ym;
    return day ? `${ym}-${String(day).padStart(2, "0")}` : null;
  }

  // Fills an empty text field; something the user already typed is never changed
  function fillText(input, value) {
    if (!input || !value || input.value.trim()) return false;
    if (input.type === "month" || input.type === "date") {
      value = dateInputValue(input.type, value);
      if (!value) return false;
    }
    // A number box takes "30", not "$30/hour"
    if (input.type === "number") {
      value = String(value)
        .match(/\d[\d,]*(?:\.\d+)?/)?.[0]
        .replace(/,/g, "");
      if (!value) return false;
    }
    input.focus();
    setValue(input, value);
    return input.value === value;
  }

  // A rich text box (role="textbox" on an editable element): the text goes
  // in as if typed, so the site's editor notices it
  function fillEditor(box, value) {
    if (!box?.isContentEditable || !value || text(box)) return false;
    box.focus();
    const range = document.createRange();
    range.selectNodeContents(box);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.execCommand("insertText", false, String(value));
    box.blur();
    return text(box).replace(/\s/g, "") === String(value).replace(/\s/g, "");
  }

  // A whole mouse press. Some dropdowns (SAP's) ignore a bare click.
  function press(el) {
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      const Event = type.startsWith("pointer") ? PointerEvent : MouseEvent;
      el.dispatchEvent(
        new Event(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          view: window,
          button: 0,
          isPrimary: true
        })
      );
    }
  }

  // Opens a list and waits until its options are shown
  async function openListbox(button) {
    const shown = () => [...document.querySelectorAll('[role="listbox"] [role="option"]')].filter(visible);
    button.click();
    for (let i = 0; i < 15; i++) {
      await sleep(100);
      if (shown().length) return shown();
    }
    // Not opened by a click: try a whole press once
    press(button);
    for (let i = 0; i < 8; i++) {
      await sleep(100);
      if (shown().length) return shown();
    }
    return [];
  }

  // Closes a list again
  function closeListbox(button) {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    if ([...document.querySelectorAll('[role="listbox"]')].some(visible)) button.click();
  }

  // The option that matches a value: exactly, or else by its first words
  function pick(options, value) {
    const wanted = value.toLowerCase();
    return (
      options.find(o => text(o) === value) ||
      options.find(o => text(o).toLowerCase() === wanted) ||
      options.find(o => text(o).toLowerCase().startsWith(wanted))
    );
  }

  // Closest option for profile values worded differently
  // ("White" -> "White (United States of America)"). `prefer` is
  // tried before word overlap, for answers whose meaning differs
  // by one word.
  function pickBest(options, value, read = text, prefer = null) {
    const wanted = value.toLowerCase().trim();
    const label = o => read(o).toLowerCase().trim();
    const escaped = wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const unique = list => (list.length === 1 ? list[0] : null);

    const found =
      options.find(o => label(o) === wanted) ||
      unique(options.filter(o => new RegExp(`^${escaped}\\b`).test(label(o)))) ||
      unique(options.filter(o => label(o) && wanted.startsWith(label(o)))) ||
      unique(options.filter(o => label(o) && (label(o).includes(wanted) || wanted.includes(label(o))))) ||
      (prefer && unique(options.filter(o => prefer.test(label(o)))));
    if (found) return found;

    const words = w => new Set(w.match(/[a-z0-9]+/g) || []);
    const want = words(wanted);
    let best = null;
    let bestScore = 0.5;
    for (const o of options) {
      const have = words(label(o));
      const score = [...want].filter(w => have.has(w)).length / Math.max(want.size, have.size, 1);
      if (score > bestScore) {
        best = o;
        bestScore = score;
      }
    }
    return best;
  }

  // ---------- dropdowns ----------
  // One way to choose in any styled dropdown: open it, type when the list
  // has to be searched, press the option, then check the site kept it.

  // The part of the page an element lives in (some sites build pages from closed-off parts)
  const rootOf = el => el?.getRootNode?.() ?? document;

  // Elements in the page and inside open shadow roots; our panel is skipped
  function deepAll(root, selector) {
    const found = [...root.querySelectorAll(selector)];
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot && el.id !== "jh-host") found.push(...deepAll(el.shadowRoot, selector));
    }
    return found;
  }

  // ---------- reading the page as the user sees it ----------
  // Sites built from web components (SmartRecruiters, Tesla and others)
  // keep a question's text, its box and its choices in separate shadow
  // roots. These walk the page in drawn order, through roots and slots.

  // The element around this one, as the user sees it on the screen
  const drawnParent = el =>
    el?.assignedSlot ||
    el?.parentElement ||
    (el && rootOf(el) instanceof ShadowRoot ? rootOf(el).host : null);

  // The elements inside this one, as the user sees them on the screen
  function drawnChildren(node) {
    if (node.shadowRoot) return node.shadowRoot.childNodes;
    if (node.tagName === "SLOT") {
      const given = node.assignedNodes({ flatten: true });
      if (given.length) return given;
    }
    return node.childNodes;
  }

  // Like closest(), but also looks outside the element's shadow root
  function drawnClosest(el, selector) {
    for (let node = el; node; node = drawnParent(node)) if (node.matches?.(selector)) return node;
    return null;
  }

  // Everything a user can type in, tick or press
  const CONTROL =
    'input:not([type="hidden"]), textarea, select, [role="textbox"], [role="radio"], [role="checkbox"], [role="combobox"], button[aria-pressed], button[aria-haspopup="listbox"]';

  // [{ text }] and [{ control }] in drawn order; text of one block is one entry
  function drawnParts(node, parts = [], block = node) {
    for (const child of drawnChildren(node)) {
      if (child.nodeType === Node.TEXT_NODE) {
        const t = child.data.replace(/\s+/g, " ");
        if (!t.trim()) continue;
        const last = parts[parts.length - 1];
        if (last?.block === block) last.text += t;
        else parts.push({ text: t, block });
      } else if (
        child.nodeType === Node.ELEMENT_NODE &&
        child.id !== "jh-host" &&
        !/^(?:script|style|svg|template|noscript|option)$/i.test(child.tagName)
      ) {
        if (child.matches(CONTROL)) {
          parts.push({ control: child });
          continue;
        }
        const style = getComputedStyle(child);
        if (style.display === "none" || style.visibility === "hidden") continue;
        drawnParts(child, parts, /^(?:inline|contents)$/.test(style.display) ? block : child);
      }
    }
    return parts;
  }

  // Text as it is drawn, also when it sits in slots or shadow roots
  // (innerText misses those: a label there reads as "" or only "*")
  const drawnText = el =>
    el
      ? drawnParts(el)
          .filter(p => p.text)
          .map(p => p.text.trim())
          .join(" ")
      : "";
  // The text of a label, also when it is built in an unusual way
  const labelText = el => {
    const t = text(el);
    return /\p{L}/u.test(t) ? t : drawnText(el) || t;
  };

  // The closest text drawn before these controls, with no other field in
  // between; `skip` says which texts are not a question
  function drawnQuestion(controls, skip) {
    for (
      let node = drawnParent(controls[0]), i = 0;
      node && node !== document.documentElement && i < 14;
      node = drawnParent(node), i++
    ) {
      if (
        !controls.every(c => {
          for (let n = c; n; n = drawnParent(n)) if (n === node) return true;
          return false;
        })
      )
        continue;
      // <x-radio-group label="...">: the component is told the question
      const told =
        node.tagName.includes("-") && (node.getAttribute("label") || node.getAttribute("aria-label"));
      const parts = drawnParts(node);
      const others = parts.some(p => p.control && !controls.includes(p.control));
      if (told && !others && !skip(told.trim())) return told.trim();
      let star = "";
      for (let at = parts.findIndex(p => p.control === controls[0]) - 1; at >= 0; at--) {
        if (parts[at].control) return "";
        const t = parts[at].text.trim();
        if (/^\*$/.test(t)) {
          star = " *";
          continue;
        }
        if (!skip(t)) return t + star;
      }
    }
    return "";
  }

  // The text that belongs to one choice alone ("Yes")
  function drawnChoiceText(input) {
    let found = "";
    for (let node = drawnParent(input), i = 0; node && i < 8; node = drawnParent(node), i++) {
      const parts = drawnParts(node);
      if (parts.filter(p => p.control).length > 1) break;
      const told = node.tagName.includes("-") && node.getAttribute("label");
      const t = parts
        .filter(p => p.text)
        .map(p => p.text.trim())
        .join(" ")
        .trim();
      if (t || told) {
        found = t || told;
        break;
      }
    }
    return found.length < 200 ? found : "";
  }

  // The smallest box around a choice that holds at least one more of its kind
  function drawnGroup(input) {
    for (let node = drawnParent(input), i = 0; node && i < 12; node = drawnParent(node), i++) {
      const same = drawnParts(node).filter(
        p => p.control && (p.control.type === input.type || p.control.getAttribute("role") === input.type)
      );
      if (same.length > 1) return node;
    }
    return drawnParent(input);
  }

  // The form's structure for the developer: tags, attributes and the
  // page's own text. Never what is typed or chosen, and the user's own
  // details (`secrets`) are blanked.
  // Text without the user's details, emails and phone numbers
  const hidePersonal = (t, secrets) =>
    secrets
      .filter(s => s && String(s).length > 2)
      .reduce(
        (out, s) => out.replace(new RegExp(String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "•••"),
        t
      )
      .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "•••")
      .replace(/\+?\d[\d ().-]{8,}\d/g, "•••");

  // Describes how a form is built, to improve the filler. Personal details are left out.
  function pageStructure(secrets = []) {
    const hide = t => hidePersonal(t, secrets);
    const keep =
      /^(?:id|name|type|role|for|label|slot|placeholder|autocomplete|required|disabled|readonly|multiple|tabindex|hidden|contenteditable|class|aria-(?!valuetext|valuenow).*|data-(?:test|qa|automation).*)$/;
    let out = "";
    const walk = (node, depth) => {
      if (out.length > 240000) return;
      if (node.nodeType === Node.TEXT_NODE) {
        const t = node.data.replace(/\s+/g, " ").trim();
        if (t) out += `${" ".repeat(depth)}"${hide(t.slice(0, 160))}"\n`;
        return;
      }
      if (
        node.nodeType !== Node.ELEMENT_NODE ||
        node.id === "jh-host" ||
        /^(?:script|style|svg|link|meta|noscript|header|footer|nav)$/i.test(node.tagName)
      )
        return;
      const attributes = [...node.attributes]
        .filter(a => keep.test(a.name))
        .map(a => ` ${a.name}="${hide(a.value.slice(0, 100))}"`)
        .join("");
      const seen = visible(node) ? "" : " (not visible)";
      out += `${" ".repeat(depth)}<${node.tagName.toLowerCase()}${attributes}>${seen}\n`;
      if (node.tagName === "TEXTAREA" || node.getAttribute("role") === "textbox") return;
      if (node.shadowRoot) {
        out += `${" ".repeat(depth + 1)}#shadow\n`;
        for (const child of node.shadowRoot.childNodes) walk(child, depth + 2);
      }
      for (const child of node.childNodes) walk(child, depth + 1);
    };
    walk(document.body, 0);
    return out;
  }

  const OPTION = '[role="option"], [role="menuitem"], [role="menuitemradio"], [role="gridcell"]';
  // Texts such as "Please select" or "Loading" that are not real choices
  const NOT_AN_OPTION =
    /^(?:no selection|select|choose|please select|no (?:results|options|matches|items)|loading|searching|-+$)/i;
  // True for an option that can really be chosen
  const usable = o =>
    visible(o) &&
    o.getAttribute("aria-disabled") !== "true" &&
    labelText(o) &&
    !NOT_AN_OPTION.test(labelText(o)) &&
    // A calendar's days are not choices
    !(o.getAttribute("role") === "gridcell" && /^\d{1,2}$/.test(text(o)));

  // Every option on the page
  const allOptions = control =>
    rootOf(control) === document ? [...document.querySelectorAll(OPTION)] : deepAll(document, OPTION);
  // The options that are visible at this moment
  const shownNow = control => new Set(allOptions(control).filter(visible));

  // The options a dropdown shows now: its own list (aria-controls), else
  // the ones that were not on the page before it was opened
  function optionsOf(control, before) {
    const root = rootOf(control);
    const ids = `${control.getAttribute("aria-controls") || ""} ${control.getAttribute("aria-owns") || ""}`
      .split(/\s+/)
      .filter(Boolean);
    for (const id of ids) {
      const list = root.getElementById?.(id) ?? document.getElementById(id);
      if (!visible(list)) continue;
      const own = [...list.querySelectorAll(OPTION)].filter(usable);
      if (own.length) return own;
      const items = [...list.querySelectorAll("li")].filter(usable);
      if (items.length) return items;
    }
    return allOptions(control).filter(o => !before.has(o) && usable(o));
  }

  // Checks again and again until something is found or the time is up
  async function until(check, ms) {
    for (let waited = 0; ; waited += 100) {
      const found = check();
      if (found) return found;
      if (waited >= ms) return null;
      await sleep(100);
    }
  }

  // Opens a dropdown list; tries several ways because sites react differently
  async function openDropdown(control, before) {
    const shown = () => {
      const list = optionsOf(control, before);
      return list.length ? list : null;
    };
    const isInput = control.tagName === "INPUT";
    if (isInput) {
      control.focus();
      press(control);
    } else control.click();
    let list = await until(shown, isInput ? 700 : 1500);
    if (!list) {
      if (isInput)
        control.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowDown", code: "ArrowDown", bubbles: true })
        );
      else press(control);
      list = await until(shown, isInput ? 500 : 800);
    }
    return list || [];
  }

  // Closes a dropdown list
  function closeDropdown(control, before) {
    const target = control.tagName === "INPUT" ? control : document.activeElement || control;
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    if (control.tagName !== "INPUT" && optionsOf(control, before).length) control.click();
    control.blur();
  }

  // What a dropdown shows as chosen ("" when nothing is). Some (react-select)
  // keep the choice in an element beside an empty text box.
  function dropdownValue(control) {
    if (control.tagName !== "INPUT") {
      const shown = labelText(control);
      return NOT_AN_OPTION.test(shown) ? "" : shown;
    }
    if (control.value.trim()) return control.value.trim();
    let box = control.parentElement;
    for (
      let i = 0;
      i < 4 &&
      box &&
      box.querySelectorAll('input:not([type=hidden]):not([aria-hidden="true"]), select, textarea').length <=
        1;
      i++, box = box.parentElement
    ) {
      const chosen = [
        ...box.querySelectorAll(
          '[class*="single-value" i], [class*="singleValue" i], [class*="multi-value" i], [class*="multiValue" i], [class*="selected-item" i]'
        )
      ]
        .map(text)
        .filter(Boolean);
      if (chosen.length) return chosen[0];
    }
    return "";
  }

  const STATES = {
    AL: "Alabama",
    AK: "Alaska",
    AZ: "Arizona",
    AR: "Arkansas",
    CA: "California",
    CO: "Colorado",
    CT: "Connecticut",
    DE: "Delaware",
    DC: "District of Columbia",
    FL: "Florida",
    GA: "Georgia",
    HI: "Hawaii",
    ID: "Idaho",
    IL: "Illinois",
    IN: "Indiana",
    IA: "Iowa",
    KS: "Kansas",
    KY: "Kentucky",
    LA: "Louisiana",
    ME: "Maine",
    MD: "Maryland",
    MA: "Massachusetts",
    MI: "Michigan",
    MN: "Minnesota",
    MS: "Mississippi",
    MO: "Missouri",
    MT: "Montana",
    NE: "Nebraska",
    NV: "Nevada",
    NH: "New Hampshire",
    NJ: "New Jersey",
    NM: "New Mexico",
    NY: "New York",
    NC: "North Carolina",
    ND: "North Dakota",
    OH: "Ohio",
    OK: "Oklahoma",
    OR: "Oregon",
    PA: "Pennsylvania",
    RI: "Rhode Island",
    SC: "South Carolina",
    SD: "South Dakota",
    TN: "Tennessee",
    TX: "Texas",
    UT: "Utah",
    VT: "Vermont",
    VA: "Virginia",
    WA: "Washington",
    WV: "West Virginia",
    WI: "Wisconsin",
    WY: "Wyoming"
  };
  const COUNTRY = [
    "United States",
    "United States of America",
    "United States (US)",
    "USA",
    "US",
    "U.S.",
    "U.S.A."
  ];
  const MONTHS = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December"
  ];

  // Other ways a site may write the same thing ("IL" / "Illinois",
  // "August" / "Aug" / "08"), the value itself first
  function sameMeaning(value) {
    const v = String(value).trim();
    const lower = v.toLowerCase();
    const state = Object.entries(STATES).find(([code, name]) => v === code || name.toLowerCase() === lower);
    if (state) return [v, state[1], state[0], `${state[1]} (${state[0]})`, `${state[0]} - ${state[1]}`];
    if (COUNTRY.some(c => c.toLowerCase() === lower)) return [v, ...COUNTRY];
    const month = MONTHS.findIndex(m => m.toLowerCase() === lower) + 1;
    if (month) return [v, v.slice(0, 3), String(month).padStart(2, "0"), String(month)];
    if (/^bachelor/i.test(v))
      return [v, "Bachelor's Degree", "Bachelors Degree", "Bachelor's", "Bachelors", "Bachelor"];
    if (/^master/i.test(v)) return [v, "Master's Degree", "Masters Degree", "Master's", "Masters", "Master"];
    return [v];
  }

  // True when a text says "no" or "not". "I am a veteran" and "I am not a veteran" must never be
  // mixed up.
  const negative = s => /\b(?:no|not|never|non)\b|n['’]t\b/i.test(s);
  // The separate words of a text
  const wordsOf = s => new Set(s.toLowerCase().match(/[a-z0-9]+/g) || []);

  const SMALL_WORDS = new Set(["at", "of", "the", "in", "and", "a", "an"]);
  // The important words, in a fixed order, so "University of Illinois" equals "Illinois
  // University"
  const mainWords = s =>
    [...wordsOf(s)]
      .filter(w => !SMALL_WORDS.has(w))
      .sort()
      .join(" ");

  // `strict`: names of schools. Only the same name counts ("University of
  // Illinois Chicago" is "... at Chicago", never "... Springfield")
  // The option that means the value: the same words, else nearly all the
  // same words, else pickBest. One that differs by a "not" never counts.
  function bestOption(options, value, read = text, prefer = null, strict = false) {
    const label = o => read(o).toLowerCase().trim();
    const values = sameMeaning(value);
    for (const v of values) {
      const exact = options.find(o => label(o) === v.toLowerCase());
      if (exact) return exact;
    }
    if (strict) return options.find(o => mainWords(label(o)) === mainWords(value)) ?? null;
    const wanted = wordsOf(values[0]);
    const close = options
      .map(o => {
        const have = wordsOf(label(o));
        return [o, [...wanted].filter(w => have.has(w)).length / Math.max(wanted.size, have.size, 1)];
      })
      .filter(([o, score]) => score >= 0.8 && negative(label(o)) === negative(value))
      .sort((a, b) => b[1] - a[1]);
    if (close.length && close[0][1] !== close[1]?.[1]) return close[0][0];

    // Two letters ("IL", "US") are only ever a whole option, never part of one
    const loose = values[0].length <= 2 && values.length > 1 ? values[1] : values[0];
    const found = pickBest(options, loose, read, prefer);
    if (!found) return null;
    const a = label(found);
    const b = loose.toLowerCase();
    return a.startsWith(b) || b.startsWith(a) || negative(a) === negative(b) ? found : null;
  }

  // Types text in a search field, so the site starts searching
  function typeInto(input, value) {
    input.focus();
    const key = { key: value.slice(-1) || "Backspace", bubbles: true };
    input.dispatchEvent(new KeyboardEvent("keydown", key));
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new InputEvent("input", { bubbles: true, data: value, inputType: "insertText" }));
    input.dispatchEvent(new KeyboardEvent("keyup", key));
  }

  // The choices of a dropdown, as text; it is closed again
  async function dropdownOptions(control) {
    const before = shownNow(control);
    const options = (await openDropdown(control, before)).map(labelText);
    closeDropdown(control, before);
    await sleep(150);
    return [...new Set(options)];
  }

  // "chosen", "typed" (the text is in the box but no option matched: the
  // user should look) or false (left empty)
  async function chooseInDropdown(control, value, prefer = null, strict = false) {
    const before = shownNow(control);
    const isInput = control.tagName === "INPUT";
    const match = () => bestOption(optionsOf(control, before), value, labelText, prefer, strict);

    async function take(option) {
      option.scrollIntoView?.({ block: "nearest" });
      // SAP's lists take a whole mouse press, not a bare click
      if (control.tagName === "BUTTON") option.click();
      else press(option);
      await sleep(250);
      if (optionsOf(control, before).length) closeDropdown(control, before);
      else if (isInput) control.blur();
      await sleep(150);
      return Boolean(dropdownValue(control));
    }

    const listed = await openDropdown(control, before);
    const direct = match();
    if (direct && (await take(direct))) return "chosen";
    if (!isInput || control.readOnly) {
      closeDropdown(control, before);
      return false;
    }

    // Search: the whole value, then its first part ("Chicago, IL" -> "Chicago")
    let listSeen = listed.length > 0;
    const searches = [
      ...new Set([
        ...sameMeaning(value)
          .slice(0, 2)
          .filter(v => v.length > 2 || /^\d+$/.test(v)),
        String(value).split(",")[0].trim(),
        // A school list may write the end another way ("... - Chicago")
        ...(strict && value.trim().split(/\s+/).length > 2
          ? [value.trim().split(/\s+/).slice(0, -1).join(" ")]
          : [])
      ])
    ].filter(Boolean);
    for (const search of searches) {
      typeInto(control, search);
      // The same answer twice in a row: the list has stopped changing
      let last = null;
      const option = await until(
        () => {
          if (optionsOf(control, before).length) listSeen = true;
          const now = match();
          const steady = now && labelText(now) === last ? now : null;
          last = now ? labelText(now) : null;
          return steady;
        },
        listSeen ? 2000 : control.getAttribute("aria-autocomplete") === "list" ? 2500 : 1200
      );
      if (option && (await take(option))) return "chosen";
    }

    // A fixed list without this answer: leave it empty, not half-typed
    if (listed.length) {
      typeInto(control, "");
      closeDropdown(control, before);
      return false;
    }
    setValue(control, String(value));
    closeDropdown(control, before);
    await sleep(150);
    return dropdownValue(control) ? "typed" : false;
  }

  // Lever's "Current location": typed like a person, picked from its list.
  // Used by lever-fill.js and page-fill.js.
  const plain = el => (el.textContent || "").replace(/\s+/g, " ").trim();
  // Types the city on a Lever form and picks the right suggestion
  async function pickLeverLocation(input, contact) {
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

    const items = await until(() => {
      const found = Array.from(document.querySelectorAll(".dropdown-location"));
      return found.length ? found : null;
    }, 6000);
    if (!items) return false;
    const match = items.find(item => {
      const place = plain(item);
      return (
        place.toLowerCase().startsWith(contact.city.toLowerCase() + ",") &&
        new RegExp(`\\b${contact.stateCode}\\b`).test(place) &&
        /\b(USA|United States)\b/.test(place)
      );
    });
    if (!match) return false;

    // The dropdown reacts to a mouse press, not to click() alone
    for (const type of ["mousedown", "mouseup", "click"]) {
      match.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
    }
    await sleep(300);
    const stored = document.getElementById("selected-location")?.value || "";
    try {
      return JSON.parse(stored).name === plain(match);
    } catch {
      return false;
    }
  }

  // Styled checkboxes and radios (Workday and others) may ignore a click on
  // the hidden input; then its label is clicked
  function clickChoice(input) {
    const before = input.checked;
    input.click();
    if (input.checked === before) {
      const label =
        (input.id && rootOf(input).querySelector(`label[for="${CSS.escape(input.id)}"]`)) ||
        input.closest("label") ||
        input.parentElement;
      label?.click();
    }
    return input.checked !== before;
  }

  // The text that belongs to a tick box or choice
  function labelOf(input) {
    // The label may be in the same shadow root as the input
    const root = input.getRootNode?.() ?? document;
    return (
      labelText(input.id && root.querySelector?.(`label[for="${CSS.escape(input.id)}"]`)) ||
      labelText(input.closest("label")) ||
      input.getAttribute("aria-label") ||
      ""
    );
  }

  // True when the page asks "are you a human?". The app never tries to get past this.
  const humanCheck = () =>
    [
      ...document.querySelectorAll(
        'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare"]'
      )
    ].some(visible);

  // The page asks for a security clearance or U.S. citizenship, which
  // the user does not have. Keep in step with
  // backend/src/filters/eligibility.ts. "U.S. person" is not matched.
  const NOT_ELIGIBLE =
    /security clearance|clearance (?:is )?required|secret clearance|ts\/sci|top secret|dod clearance|public trust|u\.?s\.? citizenship (?:is )?required|requires? u\.?s\.? citizenship|must be (?:a )?u\.?s\.? citizens?|u\.?s\.? citizens? only|only u\.?s\.? citizens/i;
  // The phrase on the page that asks for a clearance or citizenship, if there is one
  const notEligible = () => NOT_ELIGIBLE.exec(document.body?.innerText || "")?.[0] || null;

  // Puts a file (base64) into a file input as if the user chose it
  function uploadFile(input, file, type = "application/pdf") {
    const bytes = Uint8Array.from(atob(file.base64), c => c.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], file.name, { type }));
    input.files = transfer.files;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // Puts our panel on the page inside its own shadow root: the site's
  // CSS (line heights, sizes, div rules) cannot squash or overlap it.
  // It sits in a top corner (Submit buttons are usually at the bottom);
  // ⇄ moves it to the other top corner (remembered for this site) and
  // – folds it to its title.
  function mountPanel(panel) {
    document.getElementById("jh-host")?.remove();
    const host = document.createElement("div");
    host.id = "jh-host";
    host.style.cssText = "all:initial;position:fixed;top:0;right:0;width:0;height:0;z-index:2147483647";
    const root = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent =
      "*{box-sizing:border-box;margin:0;letter-spacing:normal;text-transform:none;text-align:left;" +
      "font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:13px;line-height:1.4;" +
      "height:auto;min-height:0;max-width:none;float:none}" +
      "div{display:block}button{display:block;line-height:1.3;font-weight:600}" +
      ".jh-bar{position:absolute;top:6px;right:6px;display:flex;gap:4px}" +
      ".jh-bar button{width:24px;height:22px;padding:0;border:1px solid #ccc;border-radius:5px;background:#fff;color:#333;cursor:pointer;text-align:center}" +
      ".jh-min>:not(:first-child):not(.jh-bar){display:none!important}";

    const SIDE_KEY = "jh-panel-side";
    const place = side => {
      Object.assign(panel.style, {
        top: "16px",
        bottom: "auto",
        left: side === "left" ? "16px" : "auto",
        right: side === "left" ? "auto" : "16px"
      });
    };
    let side = "right";
    try {
      side = localStorage.getItem(SIDE_KEY) === "left" ? "left" : "right";
    } catch {
      /* storage blocked */
    }
    place(side);
    panel.style.paddingRight = "70px";

    const bar = document.createElement("div");
    bar.className = "jh-bar";
    const move = document.createElement("button");
    move.textContent = "⇄";
    move.title = "Move to the other corner";
    move.addEventListener("click", () => {
      side = side === "left" ? "right" : "left";
      place(side);
      try {
        localStorage.setItem(SIDE_KEY, side);
      } catch {
        /* storage blocked */
      }
    });
    const fold = document.createElement("button");
    fold.textContent = "–";
    fold.title = "Fold / unfold";
    fold.addEventListener("click", () => {
      const folded = panel.classList.toggle("jh-min");
      fold.textContent = folded ? "+" : "–";
    });
    bar.append(move, fold);
    panel.appendChild(bar);

    root.append(style, panel);
    document.documentElement.appendChild(host);
    return host;
  }

  // Questions left empty after filling: what the user types there is
  // sent to the app when they press Submit or Next (or "I submitted
  // this"), so the same question is filled next time. Each entry is
  // { label, type, options, read() } where read() gives the current
  // value ("" while empty); each one is sent once.
  const pendingLearn = [];
  let learnHooked = false;

  // Called when the user presses Submit / Next, before the page changes
  const sentHooks = [];
  // Runs something at the moment the user sends the form
  const onSent = hook => {
    sentHooks.push(hook);
    learnWhenSent([]);
  };

  // Collects what the user typed and gives it to the app to remember
  function flushLearn() {
    for (const hook of sentHooks) {
      try {
        hook();
      } catch {
        /* a report must not stop the learning */
      }
    }
    const answers = [];
    for (const entry of [...pendingLearn]) {
      let value = "";
      try {
        value = String(entry.read() || "").trim();
      } catch {
        value = "";
      }
      if (!value) continue;
      answers.push({ label: entry.label, type: entry.type, options: entry.options || [], value });
      pendingLearn.splice(pendingLearn.indexOf(entry), 1);
    }
    if (answers.length) send({ type: "learn", url: location.href, answers });
  }

  // Waits until the user presses Submit or Next, then learns the answers the user typed
  function learnWhenSent(entries) {
    for (const entry of entries) {
      if (entry.label && !pendingLearn.some(p => p.label === entry.label)) pendingLearn.push(entry);
    }
    if (learnHooked) return;
    learnHooked = true;
    document.addEventListener(
      "click",
      event => {
        const button = event.target.closest?.('button, input[type="submit"], [role="button"]');
        const name = (
          button?.innerText ||
          button?.value ||
          button?.getAttribute?.("aria-label") ||
          ""
        ).trim();
        if (button && /^(?:submit|send|next|save and continue|continue|review)\b/i.test(name)) flushLearn();
      },
      true
    );
    document.addEventListener("submit", flushLearn, true);
  }

  // Brings a field into view, puts the cursor in it and flashes it
  function goTo(box) {
    if (!box?.isConnected) return;
    box.scrollIntoView({ behavior: "smooth", block: "center" });
    const input = box.matches?.("input, textarea, select, button")
      ? box
      : box.querySelector?.('input:not([type="hidden"]), textarea, select, button, [role="combobox"]');
    setTimeout(() => input?.focus?.({ preventScroll: true }), 400);
    const before = box.style.boxShadow;
    box.style.boxShadow = "0 0 0 6px rgba(220, 38, 38, .35)";
    setTimeout(() => {
      box.style.boxShadow = before;
    }, 1200);
  }

  // The panel's "Still empty" list: each line jumps to its field, the
  // heading to the first one. Drawn again only when the list changes
  // (the page fillers check every few seconds).
  function showMissing(target, items) {
    const key = items.map(i => i.label).join("\n");
    if (target.dataset.key === key) return;
    target.dataset.key = key;
    target.textContent = "";
    target.style.whiteSpace = "normal";
    if (!items.length) return;
    const line = (label, box, bold) => {
      const div = document.createElement("div");
      div.textContent = label;
      div.title = "Go to this field";
      div.style.cssText = `cursor:pointer;text-decoration:underline;text-underline-offset:2px;padding:1px 0;${bold ? "font-weight:600" : ""}`;
      div.addEventListener("click", () => goTo(box));
      return div;
    };
    target.append(line(`Still empty (${items.length}): go to the first ↓`, items[0].box, true));
    for (const item of items) target.append(line(`• ${item.label}`, item.box, false));
  }

  window.__jobHunterCommon = {
    code,
    send,
    sleep,
    visible,
    text,
    labelText,
    setValue,
    fillText,
    fillEditor,
    openListbox,
    closeListbox,
    pick,
    pickBest,
    clickChoice,
    press,
    labelOf,
    humanCheck,
    uploadFile,
    notEligible,
    mountPanel,
    learnWhenSent,
    flushLearn,
    onSent,
    hidePersonal,
    goTo,
    showMissing,
    drawnClosest,
    drawnQuestion,
    drawnChoiceText,
    drawnGroup,
    pageStructure,
    pickLeverLocation,
    rootOf,
    deepAll,
    sameMeaning,
    bestOption,
    chooseInDropdown,
    dropdownOptions,
    dropdownValue
  };
})();
