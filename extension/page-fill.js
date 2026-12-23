/*
 * "Fill this page"
 *
 * In plain words: the main form filler, for the website of any company. It reads the questions on
 * the page, gets the answers from the app and fills them in. Yellow means "please check this", red
 * means "still empty". The user presses Submit.
 */

// "Fill this page": fills a job application on any company career
// site in the user's own browser. Contact details, links, education,
// resume and voluntary self-identification come from the profile;
// other questions are answered by the local app. Required fields
// still empty are outlined in red. Never clicks Submit: the user
// submits, then presses "I submitted this".

(() => {
  // Injected again by a second click: just fill again
  if (window.__jobHunterPage) {
    window.__jobHunterPage.run();
    return;
  }

  const {
    send,
    sleep,
    visible,
    text,
    labelText,
    setValue,
    fillText,
    fillEditor,
    rootOf,
    deepAll,
    pickLeverLocation,
    sameMeaning,
    bestOption,
    chooseInDropdown,
    dropdownOptions,
    dropdownValue,
    drawnClosest,
    drawnQuestion,
    drawnChoiceText,
    drawnGroup,
    pageStructure,
    pickBest,
    clickChoice,
    labelOf,
    uploadFile,
    notEligible,
    learnWhenSent,
    flushLearn,
    onSent,
    hidePersonal
  } = window.__jobHunterCommon;

  // Greenhouse: the same address for a job on its board, in an embedded
  // form (/embed/job_app?for=acme&token=123) and after Submit
  const onGreenhouse = /^(?:job-)?boards(?:\.eu)?\.greenhouse\.io$/.test(location.hostname);
  const onLever = /^jobs(?:\.eu)?\.lever\.co$/.test(location.hostname);
  // The address of the job, written the same way every time
  function pageAddress() {
    if (!onGreenhouse) return location.href;
    const query = new URLSearchParams(location.search);
    const [, board, job] = location.pathname.match(/^\/([\w-]+)\/jobs\/(\d+)/) || [
      null,
      query.get("for"),
      query.get("token")
    ];
    return board && job ? `https://${location.hostname}/${board}/jobs/${job}` : location.href;
  }

  // ---------- panel ----------

  const panel = document.createElement("div");
  panel.setAttribute(
    "style",
    "position:fixed;bottom:16px;right:16px;z-index:2147483647;width:300px;" +
      "font:13px/1.4 system-ui,sans-serif;color:#111;background:#fff;max-height:70vh;overflow:auto;" +
      "border:2px solid #2563eb;border-radius:10px;box-shadow:0 4px 16px rgba(0,0,0,.25);padding:10px"
  );
  panel.innerHTML =
    '<div style="font-weight:700;margin-bottom:4px">🤖 CS Basher</div>' +
    '<div data-jh="status" style="white-space:pre-line"></div>' +
    '<div data-jh="missing" style="white-space:pre-line;color:#dc2626;margin-top:4px;max-height:160px;overflow:auto"></div>' +
    '<div style="display:flex;gap:6px;margin-top:6px">' +
    '<button data-jh="fill" style="flex:1;padding:6px;border:0;border-radius:6px;background:#2563eb;color:#fff;font-weight:600;cursor:pointer">Fill again</button>' +
    '<button data-jh="done" style="flex:1;padding:6px;border:0;border-radius:6px;background:#16a34a;color:#fff;font-weight:600;cursor:pointer">I submitted this</button>' +
    "</div>";

  // Shows a message in the small panel on the page
  const status = message => {
    panel.querySelector('[data-jh="status"]').textContent = message;
  };

  panel.querySelector('[data-jh="done"]').addEventListener("click", async () => {
    flushLearn();
    const result = await send({ type: "pg-submitted", url: pageAddress() });
    status(
      result.ok
        ? `🎉 Recorded as submitted${result.company ? ` (${result.company})` : ""}.`
        : 'The app has no application for this page. After you submit, press "I submitted this" in the extension.'
    );
  });

  // ---------- reading the form ----------

  // True for our own panel, which must not be filled
  const isOurs = el => panel.contains(el);

  // Parent, crossing from a shadow root up to its host element
  const parentOf = el => el?.parentElement || (rootOf(el) instanceof ShadowRoot ? rootOf(el).host : null);

  // The form with the most fields (or the whole page)
  function formRoot() {
    // Counted by what is on screen: a hidden step or a newsletter box is
    // not the form, and some sites keep their questions outside any <form>
    const count = box =>
      deepAll(box, "input, textarea, select").filter(
        el => el.type !== "hidden" && (visible(el) || visible(el.parentElement))
      ).length;
    const forms = deepAll(document, "form")
      .map(form => [form, count(form)])
      .sort((a, b) => b[1] - a[1]);
    return forms[0]?.[1] >= 3 && forms[0][1] >= count(document.body) / 2 ? forms[0][0] : document.body;
  }

  // Label of a single control
  function controlLabel(el) {
    const root = rootOf(el);
    const byFor = el.id && root.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    const labelledBy = (el.getAttribute("aria-labelledby") || "")
      .split(/\s+/)
      .map(id => labelText(id && root.getElementById?.(id)))
      .filter(Boolean)
      .join(" ");
    // Ashby and others point the label at the field's name, not its id
    const byName = !byFor && el.name && root.querySelector(`label[for="${CSS.escape(el.name)}"]`);
    const names = [
      labelText(byFor),
      labelText(byName),
      labelledBy,
      el.getAttribute("aria-label"),
      labelText(el.closest("label"))
    ].filter(Boolean);
    // A dropdown named only "Select" (Rippling) says nothing: the question
    // is the text drawn before it
    const named = names.find(n => cleanLabel(n)) || "";
    if (named && !GENERIC_HINT.test(named)) return named;
    if (root instanceof ShadowRoot || (names.length && !named)) {
      const asked = drawnQuestion([el], notAQuestion);
      if (asked) return asked;
    }
    if (named) return named;
    // A hint like "Please enter" or "YYYY-MM" is not the question: the
    // text above the field is (with a format hint kept after it)
    const hint = (el.getAttribute("placeholder") || "").trim();
    if (hint && !GENERIC_HINT.test(hint)) return hint;
    const near = nearbyText(el);
    if (near && hint && FORMAT_HINT.test(hint)) return `${near} (${hint})`;
    return near || hint;
  }

  const FORMAT_HINT = /^[ymd]{1,4}(?:[\/\-. ][ymd]{1,4}){0,2}$/i;
  const GENERIC_HINT = new RegExp(
    `^(?:please )?(?:enter|select|choose|type|input|fill in)\\b.{0,25}$|${FORMAT_HINT.source}`,
    "i"
  );

  // "3.Questions", "Step 2: My Information", "5. Submit Application":
  // a step of the form, not a question
  // An icon's fallback text ("SVGs not supported by this browser.")
  const ICON_TEXT = /not supported by (?:this|your) browser/i;
  const STEP_HEADING = /^(?:step\s*)?\d+\s*[.):]\s*[^?]{1,35}$/i;

  // Question text near a group of radios/checkboxes or an unlabelled field
  // Text that is a choice itself ("Yes", "No") is not the question.
  // A <label> is a choice only when it belongs to a radio or checkbox
  // (Ashby's question titles are labels too).
  function isChoice(node) {
    if (node.closest('[role="radio"], [aria-pressed], button, option')) return true;
    const label = node.closest("label");
    const target = label && (label.control || label.querySelector("input"));
    return Boolean(target) && /^(?:radio|checkbox)$/i.test(target.type);
  }

  // Texts drawn before a field that don't ask anything: a character
  // counter, a step heading, a choice ("Yes") of the question before
  const notAQuestion = t =>
    !t ||
    t.length > 600 ||
    /^\d+\s*\/\s*\d+$/.test(t) ||
    /^(?:yes|no|optional|required|error)$/i.test(t) ||
    STEP_HEADING.test(t) ||
    GENERIC_HINT.test(t) ||
    ICON_TEXT.test(t) ||
    !/[a-z]{2}/i.test(t);

  // The closest question text above the field (text further up the
  // page, like a resume box's "or drag and drop here", is not it)
  function nearbyText(el) {
    return siblingText(el) || headingText(el);
  }

  // The nearest block of text right before the field (or one of its
  // containers), stopping at another field: the usual "question in a
  // plain div above the answer" layout
  function siblingText(el) {
    let node = el;
    for (let i = 0; i < 5 && node && node !== document.body; i++, node = parentOf(node)) {
      for (let s = node.previousElementSibling; s; s = s.previousElementSibling) {
        if (isOurs(s) || !visible(s)) continue;
        if (
          s.matches('input, textarea, select, [role="textbox"]') ||
          s.querySelector(
            'input:not([type="hidden"]), textarea, select, [role="textbox"], [role="radio"], button[aria-pressed]'
          )
        )
          break;
        const t = text(s);
        if (
          t &&
          t.length < 400 &&
          !isChoice(s) &&
          !STEP_HEADING.test(t) &&
          !GENERIC_HINT.test(t) &&
          !ICON_TEXT.test(t)
        )
          return t;
      }
    }
    return "";
  }

  // The question above a field, when the field has no name of its own
  function headingText(el) {
    let node = parentOf(el);
    for (let i = 0; i < 4 && node; i++, node = parentOf(node)) {
      const before = [
        ...node.querySelectorAll("legend, label, [class*='label' i], [class*='question' i], h3, h4, p, span")
      ].filter(
        h =>
          text(h) &&
          !isChoice(h) &&
          !h.querySelector("input, textarea, select") &&
          text(h).length < 400 &&
          !STEP_HEADING.test(text(h)) &&
          !ICON_TEXT.test(text(h)) &&
          !h.contains(el) &&
          h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING
      );
      const outer = before.filter(h => !before.some(o => o !== h && o.contains(h)));
      if (outer.length) return text(outer[outer.length - 1]);
    }
    return "";
  }

  // The texts a page officially links to a field
  function labelledParts(el) {
    return (el?.getAttribute("aria-labelledby") || "")
      .split(/\s+/)
      .map(id => labelText(id && rootOf(el).getElementById?.(id)))
      .filter(Boolean);
  }

  // The question that belongs to a group of choices
  function groupLabel(inputs) {
    const first = inputs[0];
    const fieldset = drawnClosest(first, "fieldset, [role='radiogroup'], [role='group']");
    const legend = fieldset?.querySelector("legend");
    if (legend && text(legend)) return text(legend);
    const caption = labelledParts(fieldset).join(" ");
    if (cleanLabel(caption)) return caption;
    // Some forms name every radio with both the question and its option.
    const shared = labelledParts(first).filter(t => inputs.every(i => labelledParts(i).includes(t)));
    if (inputs.length > 1 && shared.length) return shared.join(" ");
    if (fieldset?.getAttribute("aria-label")) return fieldset.getAttribute("aria-label");
    if (inputs.length === 1 && first.type !== "radio")
      return (rootOf(first) instanceof ShadowRoot && drawnChoiceText(first)) || controlLabel(first);
    if (rootOf(first) instanceof ShadowRoot) {
      const choices = inputs.map(optionText);
      const asked = drawnQuestion(inputs, t => notAQuestion(t) || choices.includes(t));
      if (asked) return asked;
    }
    if (inputs.length === 1) return controlLabel(first);
    return nearbyText(fieldset || first.parentElement);
  }

  // Native inputs, role="radio" elements and toggle buttons
  const isChecked = el =>
    el.tagName === "INPUT"
      ? el.checked
      : el.getAttribute("aria-checked") === "true" || el.getAttribute("aria-pressed") === "true";
  // The text of one choice
  const optionText = el =>
    (el.tagName === "INPUT" ? labelOf(el) : labelText(el) || el.getAttribute("aria-label")) ||
    labelledParts(el).at(-1) ||
    drawnChoiceText(el) ||
    "";

  // True when the form insists on an answer
  const isRequired = (els, label) =>
    els.some(el => el.required || el.getAttribute("aria-required") === "true") ||
    /[*✱]|\(required\)/i.test(label);

  // "Worked here before? * Select an option" -> "Worked here before?"
  const cleanLabel = label =>
    label
      .replace(/✱/g, "*")
      .replace(/\s+/g, " ")
      .replace(/^\s*\*\s*/, "")
      .replace(/\s*\(required\)/gi, "")
      .replace(/\s*\*.*$/, "")
      .replace(/\s*(?:please )?(?:select|choose)(?: an?| one)?(?: option)?\.{0,3}\s*$/i, "")
      .trim();

  // Nearest section heading before an element ("Education",
  // "Work Experience"), to tell same-named fields apart
  function sectionOf(el) {
    const headings = [
      ...document.querySelectorAll(
        "h1, h2, h3, h4, h5, legend, [role='heading'], [class*='section' i] > [class*='title' i]"
      )
    ].filter(h => !isOurs(h) && h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    return text(headings[headings.length - 1]) || "";
  }

  // The select a styled dropdown stands for, when it is right beside it
  function drawnOver(el) {
    let box = el.parentElement;
    for (let i = 0; i < 3 && box; i++, box = box.parentElement) {
      // Several labels: the list near it is another question
      if (box.querySelectorAll('[role="combobox"]').length > 1 || box.querySelectorAll("label").length > 1)
        return null;
      const select = box.querySelector("select");
      if (select) return select.options.length > 1 ? select : null;
    }
    return null;
  }

  // Some dropdowns are named by the question and the answer chosen
  // (Airtable: "Age Range 18-24"): the question alone
  function withoutValue(label, el) {
    if (el.tagName !== "BUTTON" && el.getAttribute("role") !== "combobox") return label;
    const value = dropdownValue(el);
    return value && label !== value && label.endsWith(value) ? label.slice(0, -value.length).trim() : label;
  }

  // Rich text boxes (Airtable's long answers) hold text, not a value
  const boxText = el => ("value" in el ? el.value : text(el)).trim();

  // One entry per question: radios and checkboxes grouped by name
  function readFields() {
    const root = formRoot();
    const fields = [];
    const groups = new Map();
    const groupIds = new Map();
    function groupId(group) {
      if (!groupIds.has(group)) groupIds.set(group, groupIds.size);
      return groupIds.get(group);
    }

    // Also dropdowns drawn as a <div role="combobox"> (SAP SuccessFactors)
    // or a labelled menu button; the hidden text box such a dropdown keeps
    // beside it (aria-hidden) is not a field
    const controls = deepAll(
      root,
      'input, textarea, select, [role="textbox"]:not(input):not(textarea):not([aria-readonly="true"]), button[aria-haspopup="listbox"], [role="combobox"]:not(input):not(select), ' +
        'button[aria-haspopup="menu"][aria-labelledby], button[aria-haspopup="true"][aria-labelledby]'
    ).filter(
      el =>
        !isOurs(el) &&
        !el.disabled &&
        !(
          el.tagName === "INPUT" &&
          el.getAttribute("aria-hidden") === "true" &&
          !/^(?:file|radio|checkbox)$/.test(el.type)
        )
    );

    for (const el of controls) {
      const type = el.tagName === "INPUT" ? (el.type || "text").toLowerCase() : el.tagName.toLowerCase();

      // (a <button> here is a dropdown, not a button to press)
      if (
        el.tagName === "INPUT" &&
        [
          "hidden",
          "submit",
          "button",
          "reset",
          "image",
          "search",
          "password",
          "week",
          "time",
          "datetime-local"
        ].includes(type)
      )
        continue;

      if (type === "radio" || type === "checkbox") {
        // Hidden box behind styled Yes/No buttons (Ashby): the buttons count
        if (el.parentElement?.querySelector(":scope > [aria-pressed]")) continue;
        if (!visible(el) && !visible(el.closest("label")) && !visible(el.parentElement)) continue;
        // Same-named choices in one shadow root (or the page) are one
        // question. A choice alone in its own root, or without a name,
        // goes with the choices drawn around it.
        const home = rootOf(el);
        const named = el.name
          ? [...home.querySelectorAll(`input[type="${type}"][name="${CSS.escape(el.name)}"]`)]
          : [];
        const inShadow = home instanceof ShadowRoot;
        const group = drawnClosest(el, '[role="radiogroup"]') || (type === "radio" ? drawnGroup(el) : null);
        const key =
          type === "radio" && named.length < 2 && group
            ? "radio:group:" + groupId(group)
            : `${type}:${el.name || el.id || "box-" + groupId(el)}${inShadow ? `@${groupId(home)}` : ""}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(el);
        continue;
      }

      if (type === "file") {
        const found = controlLabel(el) || nearbyText(el);
        // "Attach" doesn't say which file: the field's own name does
        const hidden = `${el.id} ${el.name}`.toLowerCase();
        const label = ICON_TEXT.test(found)
          ? "Resume"
          : !/^(?:attach|upload|choose|browse|select)\b.{0,30}$/i.test(found) ||
              /resume|\bcv\b|letter|transcript/i.test(found)
            ? found
            : /cover.?letter/.test(hidden)
              ? "Cover letter"
              : /resume|(?:^|[^a-z])cv(?:[^a-z]|$)/.test(hidden)
                ? "Resume"
                : labelledParts(drawnClosest(el, "[role='group'], fieldset")).join(" ") || found;
        // "Autofill from resume" boxes re-draw the whole form: we fill it ourselves
        if (/autofill|auto-fill|parse|import/i.test(label) || el.closest("[class*='autofill' i]")) continue;
        fields.push({
          el,
          id: el.id || el.name || `file-${fields.length}`,
          label,
          type: "file",
          required: isRequired([el], label),
          box: el.closest("div") || el
        });
        continue;
      }

      // A box around the real text box, or the drawn half of a native
      // select (select2): the real one counts
      if (
        (el.getAttribute("role") === "combobox" || el.tagName === "BUTTON") &&
        el.tagName !== "INPUT" &&
        (el.querySelector("input:not([type=hidden]), select") || drawnOver(el))
      )
        continue;

      const editor = el.getAttribute("role") === "textbox" && !/^(?:INPUT|TEXTAREA)$/.test(el.tagName);
      if (editor && el.querySelector("input, textarea")) continue;

      // A native select hidden behind a styled dropdown still counts
      const styledSelect =
        el.tagName === "SELECT" && !visible(el) && visible(el.parentElement) && el.options.length > 1;
      if (!visible(el) && !styledSelect) continue;

      const label = cleanLabel(withoutValue(controlLabel(el), el)) || el.name || "";
      if (!label) continue;

      const kind =
        el.tagName === "SELECT"
          ? "select"
          : el.tagName === "BUTTON" || el.getAttribute("role") === "combobox"
            ? "combobox"
            : el.tagName === "TEXTAREA" || editor
              ? "textarea"
              : "text";

      fields.push({
        el,
        id: el.id || el.name || `${kind}-${fields.length}`,
        label,
        type: kind,
        required: isRequired([el], controlLabel(el)),
        box: styledSelect ? el.parentElement : el
      });
    }

    // Styled choices without a real input: role="radio" elements
    // (SAP SuccessFactors and others) and Yes/No toggle buttons
    // (aria-pressed), grouped by their radiogroup or parent
    const styled = deepAll(
      root,
      '[role="radio"], button[aria-pressed], [role="button"][aria-pressed]'
    ).filter(
      el =>
        el.tagName !== "INPUT" &&
        !deepAll(el, "input").length &&
        !(el.shadowRoot && deepAll(el.shadowRoot, "input").length) &&
        !isOurs(el) &&
        visible(el)
    );
    for (const el of styled) {
      const group = drawnClosest(el, '[role="radiogroup"]') || el.parentElement;
      const key = "aria:" + groupId(group);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(el);
    }

    for (const [key, inputs] of groups) {
      const type = key.startsWith("checkbox") ? "checkbox" : "radio";
      const raw = groupLabel(inputs);
      const label = cleanLabel(raw);
      if (!label) continue;
      fields.push({
        inputs,
        id: key,
        label,
        type,
        required:
          isRequired(inputs, raw) ||
          drawnClosest(inputs[0], '[role="radiogroup"]')?.getAttribute("aria-required") === "true",
        box:
          drawnClosest(inputs[0], "fieldset, [role='radiogroup'], [role='group']") ||
          (inputs.length > 1 && drawnGroup(inputs[0])) ||
          inputs[0].parentElement
      });
    }

    // Components repeat the same id in each shadow root: told apart by
    // their order, or an answer would go to the wrong question
    const ids = new Map();
    for (const field of fields) {
      const key = `${field.type}:${field.id}`;
      const times = (ids.get(key) ?? 0) + 1;
      ids.set(key, times);
      if (times > 1) field.id = `${field.id}~${times}`;
    }

    // A styled dropdown shows a search box in front of the hidden list
    // it fills: one question, answered through the list
    return fields
      .filter(
        f =>
          !(
            (f.type === "text" || f.type === "combobox") &&
            fields.some(
              s =>
                s.type === "select" &&
                s.label === f.label &&
                s.el.parentElement?.parentElement?.parentElement?.contains(f.el)
            )
          )
      )
      .filter(f => !merged.has(`${f.type}:${f.id}`));
  }

  // What the field holds now, as text ("" when empty)
  function valueOf(field) {
    if (isEmpty(field)) return "";
    switch (field.type) {
      case "radio":
      case "checkbox":
        return field.inputs.filter(isChecked).map(optionText).join("; ");
      case "select":
        return field.el.selectedOptions[0]?.text?.trim() || "";
      case "combobox":
        return dropdownValue(field.el);
      case "file":
        return "";
      default:
        return boxText(field.el);
    }
  }

  // True when a field has no answer yet
  function isEmpty(field) {
    switch (field.type) {
      case "radio":
      case "checkbox":
        return !field.inputs.some(isChecked);
      case "file":
        return !field.el.files?.length;
      case "select":
        return !field.el.value || /^(?:select|choose|please)/i.test(field.el.selectedOptions[0]?.text || "");
      case "combobox":
        return !dropdownValue(field.el);
      default:
        return !boxText(field.el);
    }
  }

  // ---------- filling ----------

  // Picks an option in a standard dropdown list
  function selectNative(select, value, strict = false) {
    const options = [...select.options].filter(o => o.value && !/^(?:select|choose|please)/i.test(o.text));
    const option = bestOption(options, value, o => o.text, null, strict);
    if (!option) return false;
    select.value = option.value;
    select.dispatchEvent(new Event("input", { bubbles: true }));
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return select.value === option.value;
  }

  // A school's name must be exactly its own, not another campus
  const SCHOOL = /^(?:school|university|college|institution)\b/i;

  // Typed text no option matched stays for the user to check (yellow)
  async function selectCustom(field, value) {
    const zip = String(profile.address?.zipCode || "").slice(0, 5);
    const prefer = /address|street/i.test(field.label) && /^\d{5}$/.test(zip) ? new RegExp(zip) : null;
    const result = await chooseInDropdown(field.el, value, prefer, SCHOOL.test(field.label));
    if (result === "typed") markDraft(field);
    return Boolean(result);
  }

  // Ticks the choices that match the answer
  function choose(field, value, prefer = null) {
    const wanted = field.type === "checkbox" ? value.split(/\s*;\s*|\n/).filter(Boolean) : [value];
    let ok = false;
    for (const one of wanted) {
      const input = pickBest(field.inputs, one, optionText, prefer);
      if (input && !isChecked(input)) {
        if (input.tagName === "INPUT") ok = clickChoice(input) || ok;
        else {
          input.click();
          ok = true;
        }
      }
    }
    return ok;
  }

  // "$30/hour" in a box that wants a plain number ("Invalid number"):
  // the site marks it invalid, so put just the number
  async function numberOnlyIfRefused(field, value) {
    if (field.type !== "text" || !/\d/.test(value) || /^\s*[\d.,]+\s*$/.test(value)) return;
    await sleep(200);
    const invalid = field.el.getAttribute("aria-invalid") === "true" || field.el.matches(":invalid");
    const number = value.match(/\d[\d,]*(?:\.\d+)?/)?.[0].replace(/,/g, "");
    if (invalid && number) setValue(field.el, number);
  }

  // Answers the app had but could not put in, for the report
  const refused = new Set();
  // Fills one field and remembers when the page refused the answer
  async function fill(field, value) {
    if (!value) return false;
    const ok = await put(field, value);
    if (ok) refused.delete(draftKey(field));
    else refused.add(draftKey(field));
    return ok;
  }

  // Uses the right method for each kind of field
  async function put(field, value) {
    switch (field.type) {
      case "select":
        return selectNative(field.el, value, SCHOOL.test(field.label));
      case "combobox":
        return selectCustom(field, value);
      case "radio":
      case "checkbox":
        return choose(field, value);
      default:
        return "value" in field.el ? fillText(field.el, value) : fillEditor(field.el, value);
    }
  }

  // Someone else's details, or a fact that only looks like an address
  // ("Country of citizenship"): never filled from these patterns
  const NOT_MINE =
    /\brefer(?:ence|ral|red|rer)|emergency|supervisor|manager|recruiter|spouse|parent|guardian|\bemployer|\bcompany|citizen|national(?:ity)?\b|\bbirth|\bext(?:ension)?\b|^state (?:your|why|the|any|how|if|what)\b/i;
  // "Home State", "Your city", "What is your zip code?" -> the plain name
  const plainLabel = label =>
    label.replace(
      /^(?:(?:what is|enter|please enter) )?(?:your )?(?:(?:home|current|permanent|mailing|residential|primary|personal) )?/i,
      ""
    );

  // "Chicago, Illinois, United States", as location searches list it
  const fullLocation = p =>
    [p.address?.city, sameMeaning(p.address?.state || "")[1] ?? p.address?.state, p.address?.country]
      .filter(Boolean)
      .join(", ");

  // Values from the profile, by label
  const PROFILE = [
    [/^location \(city\)$/i, p => (p.address?.city ? fullLocation(p) : "")],
    [/^(?:legal )?first name|^given name|^first$/i, p => p.firstName],
    [/^(?:legal )?last name|^family name|^surname|^last$/i, p => p.lastName],
    [/^(?:full )?name$|^your name/i, p => `${p.firstName} ${p.lastName}`],
    [/e-?mail/i, p => p.email],
    // "Phone Country Code": +1 for a U.S. address, else left for the user
    [/country code/i, p => (/^(?:us|usa|united states)/i.test(p.address.country || "") ? "+1" : "")],
    [/phone (?:device )?type/i, () => "Mobile"],
    [/phone|mobile/i, p => p.phone],
    [/address line 1|street|^address$/i, p => p.address.street],
    [/^city|town/i, p => p.address.city],
    [/^state|province/i, p => p.address.state],
    [/postal|zip|post ?code/i, p => p.address.zipCode],
    [/^country/i, p => p.address.country],
    [/linkedin/i, p => p.linkedin],
    [/github/i, p => p.github],
    [/portfolio|personal (?:web)?site|^website/i, p => p.github],
    [/school|university|college/i, p => p.education?.university],
    [/degree/i, p => p.education?.degree],
    [/major|field of study|discipline/i, p => p.education?.major],
    [
      /graduation (?:year|date)|expected graduation/i,
      p => `${p.education?.graduationMonth ?? ""} ${p.education?.graduationYear ?? ""}`.trim()
    ],
    [/hispanic|latin[oa]/i, p => p.eeo?.hispanicEthnicity],
    [/race|ethnicity/i, p => p.eeo?.race],
    [/gender|\bsex\b/i, p => p.eeo?.gender],
    [/veteran/i, p => p.eeo?.veteranStatus],
    [/disability/i, p => p.eeo?.disabilityStatus]
  ];

  // The same by the field's own hints: the browser's autofill name, then
  // its hidden name ("candidate[first_name]")
  const AUTOFILL = {
    "given-name": p => p.firstName,
    "family-name": p => p.lastName,
    name: p => `${p.firstName} ${p.lastName}`,
    email: p => p.email,
    tel: p => p.phone,
    "tel-national": p => p.phone,
    "street-address": p => p.address.street,
    "address-line1": p => p.address.street,
    "address-level2": p => p.address.city,
    "address-level1": p => p.address.state,
    "postal-code": p => p.address.zipCode,
    country: p => p.address.country,
    "country-name": p => p.address.country
  };
  const HIDDEN_NAMES = [
    [/first_?name$|given_?name$|^fname$/, AUTOFILL["given-name"]],
    [/last_?name$|family_?name$|surname$|^lname$/, AUTOFILL["family-name"]],
    [/e_?mail(?:_?address)?$/, AUTOFILL.email],
    [/(?:phone|mobile)(?:_?number)?$/, AUTOFILL.tel],
    [/(?:address_?(?:line_?)?1|street(?:_?address)?)$/, AUTOFILL["address-line1"]],
    [/(?:^|_)city$/, AUTOFILL["address-level2"]],
    [/(?:^|_)(?:state|province|region)$/, AUTOFILL["address-level1"]],
    [/(?:zip|postal)(?:_?code)?$/, AUTOFILL["postal-code"]],
    [/(?:^|_)country$/, AUTOFILL.country],
    [/linkedin(?:_?url)?$/, p => p.linkedin],
    [/github(?:_?url)?$/, p => p.github]
  ];
  // Finds out what a field is for from its hidden name, when the label isn't clear
  function fromHints(field) {
    // A long label or a question says what it wants better than its name
    if (!field.el || field.label.length > 40 || /\?/.test(field.label)) return null;
    const autofill = (field.el.getAttribute("autocomplete") || "").toLowerCase().split(/\s+/).pop();
    if (Object.hasOwn(AUTOFILL, autofill)) return AUTOFILL[autofill];
    for (const raw of [field.el.name, field.el.id]) {
      const name = String(raw || "")
        .replace(/([a-z])([A-Z])/g, "$1_$2")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
      if (!name || NOT_MINE.test(name.replace(/_/g, " "))) continue;
      const known = HIDDEN_NAMES.find(([pattern]) => pattern.test(name));
      if (known) return known[1];
    }
    return null;
  }
  const VOLUNTARY = /hispanic|latin[oa]|race|ethnicity|gender|\bsex\b|veteran|disability/i;
  // The user's own detail that belongs in this field, such as the phone number
  function profileValue(field) {
    if (NOT_MINE.test(field.label)) return null;
    const plain = plainLabel(field.label);
    const byLabel = PROFILE.find(([pattern]) => pattern.test(field.label) || pattern.test(plain));
    return byLabel ? byLabel[1] : fromHints(field);
  }

  const FULL_MONTHS = [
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
  const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  // "August" or "Aug" becomes 8
  const monthNumber = m =>
    Number(m) ||
    MONTH_NAMES.indexOf(
      String(m || "")
        .slice(0, 3)
        .toLowerCase()
    ) + 1 ||
    null;

  // A month and year in the format the field asks for
  function dateFor(field, month, year) {
    const m = monthNumber(month);
    if (!m || !year) return null;
    const mm = String(m).padStart(2, "0");
    const el = field.el;
    // Month and year asked apart ("Start Date Month", "Start Date Year")
    const asksMonth = /\bmonth\b/i.test(field.label);
    const asksYear = /\byear\b/i.test(field.label);
    if (asksYear && !asksMonth) return String(year);
    if (asksMonth && !asksYear && el?.type !== "month")
      return field.type === "text" ? mm : FULL_MONTHS[m - 1];
    if (el?.type === "month" || el?.type === "date") return `${MONTH_NAMES[m - 1]} ${year}`;
    const hint = `${el?.placeholder || ""} ${field.label}`.toLowerCase();
    if (/yyyy-mm/.test(hint)) return `${year}-${mm}`;
    if (/mm\/dd\/yyyy/.test(hint)) return `${mm}/01/${year}`;
    if (/\byyyy\b/.test(hint) && !/mm/.test(hint)) return String(year);
    return `${mm}/${year}`;
  }

  // "work" or "education": by the section's heading, else by the nearest
  // field before it that only one of them has
  function blockOf(field, all) {
    const section = field.el ? sectionOf(field.el).toLowerCase() : "";
    if (/reference|emergency/.test(section)) return null;
    if (/educat|school|universit|academic/.test(section)) return "education";
    if (/experience|employment|work history|employer|career|professional/.test(section)) return "work";
    if (/^employer(?: name)?$/i.test(field.label)) return "work";
    const at = all.findIndex(f => f.el === field.el);
    for (let i = at - 1; i >= 0 && i >= at - 8; i--) {
      if (/^(?:employer(?: name)?|job title)$/i.test(all[i].label)) return "work";
      if (/^(?:school|university|college|degree|major|field of study)(?: name)?$/i.test(all[i].label))
        return "education";
    }
    return null;
  }

  // Work history and education dates by section; undefined when the
  // field is not one of these, null when it must stay empty (e.g.
  // "current employer" without a current job)
  function contextValue(field, all) {
    if (field.type === "file" || field.type === "radio" || field.type === "checkbox") return undefined;
    const label = field.label;
    const block = blockOf(field, all);
    const inEducation = block === "education";
    const inWork = block === "work";
    // A second job or school block is the user's: the profile has one
    const again = () =>
      all
        .slice(
          0,
          all.findIndex(f => f.el === field.el)
        )
        .some(f => f.el && f.type !== "file" && f.label === label && blockOf(f, all) === block);
    const job = profile.employment;
    const school = profile.education;

    // Lever asks everyone: the latest job, else the school (as the app does)
    if (onLever && field.el.name === "org") return job?.company || school?.university || null;
    if (/current (?:employer|company)/i.test(label)) return job?.current ? job.company : null;
    if (/current (?:position|job|title|role)/i.test(label)) return job?.current ? job.title : null;
    if (inWork && /^(?:company|employer|organization)(?: name)?$/i.test(label))
      return again() ? null : (job?.company ?? null);
    if (inWork && /^(?:position|job)? ?title$|^role$|^position$/i.test(label))
      return again() ? null : (job?.title ?? null);
    if (/start date|^from$|date from|start month/i.test(label) && (inEducation || inWork)) {
      if (again()) return null;
      return inEducation
        ? dateFor(field, school?.startMonth, school?.startYear)
        : dateFor(field, job?.startMonth, job?.startYear);
    }
    if (/end date|^to$|date to|end month|graduation date/i.test(label) && (inEducation || inWork)) {
      if (again()) return null;
      return inEducation
        ? dateFor(field, school?.graduationMonth, school?.graduationYear)
        : job?.current
          ? null
          : dateFor(field, job?.endMonth, job?.endYear);
    }
    return undefined;
  }

  // Choice questions whose options show they are voluntary
  // self-identification ("Please check one of the boxes below" with
  // disability options); undefined when not one of these
  async function fillByChoices(field) {
    if (!["radio", "checkbox", "select"].includes(field.type)) return undefined;
    const options =
      field.type === "select" ? [...field.el.options].map(o => o.text) : field.inputs.map(optionText);
    const all = options.join(" | ").toLowerCase();
    const eeo = profile.eeo || {};
    const preferFor = answer =>
      /^no\b/i.test(answer) ? /^no\b/i : /^yes\b/i.test(answer) ? /^yes\b/i : /not (?:want|wish)|decline/i;

    let answer = null;
    if (/disabilit/.test(all)) answer = eeo.disabilityStatus;
    else if (/protected veteran|not a veteran|veteran/.test(all)) answer = eeo.veteranStatus;
    else if (/hispanic|latin[oa]/.test(all) && options.length <= 4) answer = eeo.hispanicEthnicity;
    else return undefined;

    if (!answer) return false;
    if (field.type === "select") return selectNative(field.el, answer);
    return choose(field, answer, preferFor(answer));
  }

  // City, state, postcode, country: boxes some sites (Workable) merge
  // into the address field and then empty
  const LOCATION = /^city|town|^state|province|postal|zip|post ?code|^country/i;

  // The field the site moved this value into, if it did
  async function mergedInto(field, value) {
    await sleep(400);
    const now = readFields();
    const me = now.find(f => f.type === field.type && f.id === field.id);
    if (!me || !isEmpty(me) || String(value).length < 2) return null;
    return (
      now.find(
        o =>
          o !== me &&
          o.el &&
          "value" in o.el &&
          (o.type === "text" || o.type === "textarea") &&
          valueOf(o).includes(String(value))
      ) ?? null
    );
  }

  // Puts a field back to what it was
  function restore(el, value) {
    setValue(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  let profile = null;
  let resume = null;
  // The cover letter the app wrote for this job ({ name, base64, text }
  // or { error }), asked for once per fill and only when the form has a
  // cover letter field
  let coverLetter = null;
  const COVER_LETTER = /cover.?letter|motivation letter|letter of (?:motivation|interest)/i;
  // The cover letter, written once and then used again
  const letter = async () =>
    (coverLetter =
      coverLetter || (await send({ type: "pg-cover", url: pageAddress(), title: document.title })));
  let skipWarning = false;
  // Helper boxes the site merges into another field and then empties
  // (Workable's city / postcode / country go into "Address"): not
  // counted, outlined or filled again ("type:id")
  const merged = new Set();
  // Fields an AI draft filled ("type:id"): outlined in yellow until the
  // user changes them
  const drafts = new Set();
  // A unique name for a field
  const draftKey = field => `${field.type}:${field.id}`;
  // Marks an answer from the AI, until the user changes it
  function markDraft(field) {
    const key = draftKey(field);
    drafts.add(key);
    const box = field.box || field.el;
    const clear = () => drafts.delete(key);
    box?.addEventListener("input", clear, { once: true });
    box?.addEventListener("change", clear, { once: true });
  }

  // SuccessFactors can hide the resume input behind a separate dialog.
  // Only open an explicit resume dialog, never a generic attachment picker.
  // "Upload a Resume" (SAP repeats it for screen readers: "Upload a
  // ResumeUpload a Resume Opens a dialog")
  // SAP's "+" icon has no text: its name is in aria-labelledby ("Resume/CV
  // Upload a Resume Opens a dialog")
  const buttonWords = b =>
    `${b.getAttribute("aria-label") || ""} ${text(b) || labelledParts(b).join(" ")}`.trim();
  // The page's own "Upload resume" button
  const resumeButton = () =>
    deepAll(document, 'button, [role="button"]:not(input,a[href])').find(
      b =>
        visible(b) &&
        !b.disabled &&
        !isOurs(b) &&
        /(?:^|[\s*/])(?:upload|attach) (?:a |your )?(?:resume|cv)\b/i.test(buttonWords(b)) &&
        buttonWords(b).length < 90
    );
  // The dialog the resume button opened, named or not
  let openedDialog = null;
  // The window that opens for the resume
  const resumeDialog = () =>
    [...document.querySelectorAll('dialog[open], [role="dialog"]')].find(
      d =>
        visible(d) &&
        (d === openedDialog ||
          /resume|\bcv\b/i.test(
            d.getAttribute("aria-label") ||
              labelledParts(d).join(" ") ||
              text(d.querySelector("h1,h2,h3,[role=heading]"))
          ))
    );

  // Forms split into closed sections (SuccessFactors: "Profile
  // Information", the questions, ...): their fields can't be seen, so
  // they are opened first. "Expand all sections" if the page has it, else
  // each heading button whose closed part holds form fields.
  async function openSections() {
    const hiddenFields = box =>
      [
        ...(box?.querySelectorAll('input:not([type=hidden]), select, textarea, [role="combobox"]') || [])
      ].some(el => !visible(el));
    const all = deepAll(document, 'button, a, [role="button"]').find(
      b => visible(b) && !isOurs(b) && /^expand all(?: sections)?$/i.test(text(b))
    );
    // Clicking a section too would close it again
    if (all) {
      all.click();
      await sleep(500);
      return;
    }
    let opened = 0;
    for (const bar of deepAll(
      document,
      ':is(h1,h2,h3,h4,[role="heading"]) [aria-expanded="false"]:is(button,[role="button"])'
    )) {
      const controlled = bar.getAttribute("aria-controls");
      const part =
        (controlled && rootOf(bar).getElementById?.(controlled)) ||
        bar.closest(":is(h1,h2,h3,h4,[role='heading'])").parentElement;
      if (!visible(bar) || isOurs(bar) || !hiddenFields(part)) continue;
      bar.click();
      opened++;
    }
    if (opened) await sleep(300);
  }

  // Opens closed parts of the form, so that all questions can be seen
  async function prepareSections() {
    await openSections();
    // "Education Information" or SAP's "Formal Education": the smallest
    // box with that heading, an empty table and one Add button
    const addButtons = box =>
      [...box.querySelectorAll('button, [role="button"]:not(input,a[href])')].filter(
        b => visible(b) && /^add$/i.test(text(b).replace(/^[^a-z]+/i, ""))
      );
    const education = deepAll(document, 'section, fieldset, [role="region"], [role="group"], div')
      .filter(s => s.textContent.length < 600)
      .reverse()
      .find(
        s =>
          visible(s) &&
          /^(?:formal )?education(?: information)?\b/i.test(text(s)) &&
          /there are no items in this section|section with 0 rows/i.test(text(s)) &&
          addButtons(s).length === 1 &&
          !s.querySelector("input:not([type=hidden]),select,textarea")
      );
    if (profile.education?.university && education) {
      addButtons(education)[0].click();
      for (let i = 0; i < 10 && !education.querySelector("input,select,textarea"); i++) await sleep(100);
    }

    const button = resumeButton();
    if (
      !button ||
      resumeDialog() ||
      readFields().some(f => f.type === "file" && /resume|\bcv\b/i.test(f.label))
    )
      return;
    if (button.getAttribute("aria-haspopup") !== "dialog" && !/opens a dialog/i.test(buttonWords(button)))
      return;
    button.click();
    for (let i = 0; i < 12 && !resumeDialog()?.querySelector("input[type=file]"); i++) {
      await sleep(100);
      openedDialog =
        [...document.querySelectorAll('dialog[open], [role="dialog"]')].find(
          d => visible(d) && d.querySelector("input[type=file]")
        ) || null;
    }
  }

  // ---------- report: what was filled, missed or not seen ----------
  // Names, types and results only. Values are compared here on the page
  // and never sent.

  // The user's personal details, to remove them from reports
  const personal = () => {
    const p = profile || {};
    return [
      p.firstName,
      p.lastName,
      p.email,
      p.phone,
      p.address?.street,
      p.address?.zipCode,
      p.linkedin,
      p.github
    ];
  };
  const results = new Map();
  let reportId = "";
  let emptyForm = "";
  // A unique name for the result of a field
  const resultKey = f => `${draftKey(f)}:${f.label}`;
  // What a field contains now
  const held = f => (f.type === "file" ? (isEmpty(f) ? "" : "file") : valueOf(f));

  // `had`: fields that held something before this filling
  function noteResults(fields, had) {
    for (const field of fields) {
      const key = resultKey(field);
      const before = results.get(key);
      const value = held(field);
      const outcome = !value
        ? refused.has(draftKey(field))
          ? "could_not_fill"
          : "empty"
        : !had.has(key)
          ? drafts.has(draftKey(field))
            ? "draft"
            : "filled"
          : !before
            ? reportId
              ? "by_you"
              : "already"
            : before.value === value || before.outcome === "already"
              ? before.outcome
              : /^(?:filled|draft|corrected)$/.test(before.outcome)
                ? "corrected"
                : "by_you";
      results.set(key, { value, outcome, label: field.label, type: field.type, required: field.required });
    }
  }

  // Boxes, lists and choices on screen that belong to no field read above
  const CONTROL =
    'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"], [role="combobox"], [role="listbox"], ' +
    '[role="radio"], [role="checkbox"], [role="switch"], [role="spinbutton"], [role="slider"], [aria-haspopup="listbox"]';
  const mergedBoxes = [];
  // Fields on the screen the filler did not recognise, so that they can be fixed later
  function notSeen(fields) {
    const root = formRoot();
    const known = [...fields.flatMap(f => f.inputs ?? [f.el]), ...mergedBoxes];
    const boxes = fields.map(f => f.box).filter(b => b && b !== root);
    const found = deepAll(root, CONTROL).filter(
      el =>
        !isOurs(el) &&
        visible(el) &&
        !el.disabled &&
        el.getAttribute("aria-disabled") !== "true" &&
        el.getAttribute("aria-hidden") !== "true" &&
        !(
          el.tagName === "INPUT" &&
          /^(?:hidden|submit|button|reset|image|search|password|file)$/.test(el.type)
        ) &&
        !known.some(k => k === el || k.contains(el) || el.contains(k)) &&
        !boxes.some(b => b.contains(el)) &&
        !drawnOver(el) &&
        // A description drawn with a text editor (Airtable) asks nothing
        !(el.isContentEditable && !el.getAttribute("role") && (text(el) || !controlLabel(el)))
    );
    return found
      .filter(el => !found.some(o => o !== el && o.contains(el)))
      .slice(0, 30)
      .map(el => {
        let label = controlLabel(el) || "";
        const shown = text(el);
        if (shown && label !== shown && label.endsWith(shown)) label = label.slice(0, -shown.length);
        return {
          label: hidePersonal(cleanLabel(label), personal()).slice(0, 200),
          type:
            el.getAttribute("role") ||
            (el.isContentEditable
              ? "editable text"
              : el.tagName === "INPUT"
                ? el.type
                : el.tagName.toLowerCase())
        };
      });
  }

  // Tells the app which fields worked and which didn't, without the answers
  function sendReport(fields, finished) {
    const list = [...results.values()];
    const unseen = notSeen(fields);
    const missed =
      unseen.length ||
      list.some(r => r.outcome === "could_not_fill" || (r.required && r.outcome === "empty"));
    send({
      type: "pg-report",
      url: pageAddress(),
      id: reportId,
      finished,
      unseen,
      fields: list.map(({ value, label, ...r }) => ({
        ...r,
        label: hidePersonal(label, personal()).slice(0, 200)
      })),
      structure: missed && !finished ? emptyForm.slice(0, 180000) : ""
    });
  }

  // The report right after filling
  function reportFilled(fields, had) {
    // Another step of the form: a report of its own
    if (reportId && fields.filter(f => results.has(resultKey(f))).length < fields.length / 2) {
      results.clear();
      reportId = "";
    }
    noteResults(fields, had);
    reportId = reportId || crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    sendReport(fields, false);
  }

  // Submit / Next: what the user filled or changed by hand
  onSent(() => {
    const fields = reportId ? readFields() : [];
    if (!fields.some(f => results.has(resultKey(f)))) return;
    noteResults(fields, new Set(fields.filter(f => held(f)).map(resultKey)));
    sendReport(fields, true);
  });

  // Fills the whole page, step by step
  async function fillPage() {
    profile = profile || (await send({ type: "pg-profile" }));
    if (profile.error) {
      status(`❌ ${profile.error}`);
      return;
    }

    const reason = profile.hideClearance === false ? null : notEligible();
    if (reason && !skipWarning) {
      skipWarning = true;
      status(
        `⛔ This job asks for "${reason}". You're probably not eligible: close the tab, or press "Fill again" to fill it anyway.`
      );
      return;
    }

    const startFields = readFields();
    const had = new Set(startFields.filter(f => held(f)).map(resultKey));
    if (!reportId || !startFields.some(f => results.has(resultKey(f)))) emptyForm = pageStructure(personal());

    let filled = 0;
    const questions = [];
    const retry = [];
    const keyOf = f => `${f.type}:${f.id}`;

    // Files first: an upload may re-draw the form, so the other
    // fields are read again afterwards
    await prepareSections();
    const dialogFiles = resumeDialog()?.querySelectorAll("input[type=file]");
    const files =
      dialogFiles?.length === 1
        ? [{ el: dialogFiles[0], type: "file", label: "Resume" }]
        : readFields().filter(f => f.type === "file");
    for (const field of files.filter(isEmpty)) {
      // A cover letter upload: the PDF the app wrote, outlined yellow
      if (COVER_LETTER.test(field.label)) {
        status("Writing a cover letter…");
        const written = await letter();
        if (written?.base64) {
          uploadFile(field.el, written);
          await sleep(500);
          if (!isEmpty(field)) {
            filled++;
            markDraft(field);
          }
        }
        continue;
      }
      if (/transcript|portfolio|photo|other document/i.test(field.label)) continue;
      if (/resume|\bcv\b/i.test(field.label) || (files.length === 1 && !resumeButton())) {
        resume = resume || (await send({ type: "pg-resume" }));
        if (!resume.error) {
          uploadFile(field.el, resume);
          await sleep(1000);
          // Lever reads the resume and writes name, email and phone itself:
          // wait, or it would overwrite what is filled next
          if (onLever) {
            const box = field.el.closest(".application-question") || field.el.parentElement;
            for (let waited = 0; waited < 20000 && !/success/i.test(text(box)); waited += 250)
              await sleep(250);
            await sleep(2500);
          }
          if (!isEmpty(field)) filled++;
        }
      }
    }

    const fields = readFields().filter(f => f.type !== "file");
    // Values the site put there itself, before any filling
    const before = new Map(
      fields
        .filter(f => f.el && (f.type === "text" || f.type === "textarea"))
        .map(f => [keyOf(f), valueOf(f)])
    );

    for (const field of fields.filter(isEmpty)) {
      // The profile has only a primary number. Don't send a second phone to AI.
      if (/^(other|secondary|alternate|additional)\s+(?:phone|mobile)/i.test(field.label)) continue;
      // Address line 2 stays empty without an apartment (not the whole address again)
      if (/address line 2|^apt|apartment|suite/i.test(field.label) && !profile.address?.apartment) continue;

      if (field.el?.id === "location-input" && onLever) {
        const state = sameMeaning(profile.address?.state || "").find(v => /^[A-Z]{2}$/.test(v));
        if (
          profile.address?.city &&
          state &&
          (await pickLeverLocation(field.el, { city: profile.address.city, stateCode: state }))
        )
          filled++;
        continue;
      }

      // A cover letter text box: the letter's text, outlined yellow
      if (field.type === "textarea" && COVER_LETTER.test(field.label)) {
        status("Writing a cover letter…");
        const written = await letter();
        if (written?.text && (await fill(field, written.text))) {
          filled++;
          markDraft(field);
        }
        continue;
      }

      // Work history and dates from the profile (null: leave empty)
      const fromContext = contextValue(field, fields);
      if (fromContext !== undefined) {
        if (fromContext && (await fill(field, fromContext))) filled++;
        continue;
      }

      // Voluntary questions recognized by their choices
      const eeo = await fillByChoices(field);
      if (eeo !== undefined) {
        if (eeo) filled++;
        continue;
      }

      // A Yes/No question ("Do you attend a university?") is not a
      // profile field like a school name; "What is your zip code?" still is
      const choices = field.inputs
        ? field.inputs.map(optionText)
        : field.type === "select"
          ? [...field.el.options].map(o => o.text)
          : [];
      const yesNo = choices.some(t => /^\s*yes\b/i.test(t)) && choices.some(t => /^\s*no\b/i.test(t));
      // ("Are you Hispanic or Latino?" is one the profile answers)
      const voluntary = VOLUNTARY.test(field.label);
      // "I am not a protected veteran" does not say the user never served
      if (
        yesNo &&
        /veteran/i.test(field.label) &&
        !/protected/i.test(field.label) &&
        /protected/i.test(profile.eeo?.veteranStatus || "")
      )
        continue;
      const known = (!yesNo || voluntary) && profileValue(field);
      const value = known ? known(profile) : null;
      // A country code list may show only the countries' names
      const done = known
        ? (await fill(field, value)) ||
          Boolean(
            value &&
            /country code/i.test(field.label) &&
            field.type !== "text" &&
            (await fill(field, profile.address.country))
          )
        : false;
      if (known && !done) {
        // A list that may fill only after another one (city after state)
        if (value && field.el) retry.push([field, value]);
        // A list that words it differently: asked below with its choices.
        // Never voluntary questions, addresses or a text box.
        if (
          !value ||
          (voluntary && !yesNo) ||
          LOCATION.test(plainLabel(field.label)) ||
          !["select", "combobox"].includes(field.type)
        )
          continue;
      }
      if (done) {
        const into = LOCATION.test(field.label) ? await mergedInto(field, value) : null;
        if (!into) {
          filled++;
          continue;
        }
        // The site moved it into another field: not a field of its own.
        // That field held the site's own guess before (Workable puts a
        // location from the internet connection there): put it back.
        merged.add(keyOf(field));
        mergedBoxes.push(field.el);
        if (before.get(keyOf(into))) {
          restore(into.el, before.get(keyOf(into)));
          markDraft(into);
        }
        continue;
      }

      let options = [];
      if (field.type === "select") {
        const realOptions = () =>
          [...field.el.options]
            .map(o => o.text.trim())
            .filter(o => o && !/^(?:select|choose|please)/i.test(o));
        // Some sites load the choices when the list is opened
        if (!realOptions().length) {
          field.el.dispatchEvent(new Event("focus"));
          field.el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
          await sleep(700);
          field.el.blur();
        }
        options = realOptions();
      } else if (field.type === "combobox") {
        // A very long list is searched by typing the answer instead
        options = await dropdownOptions(field.el);
        if (options.length > 80) options = [];
      } else if (field.type === "radio" || field.type === "checkbox") {
        options = field.inputs.map(i => optionText(i).replace(/\s*\*\s*$/, "")).filter(Boolean);
      }

      questions.push({
        field,
        id: field.id,
        label: field.label,
        type: field.type === "combobox" ? (options.length ? "select" : "text") : field.type,
        options,
        required: field.required
      });
    }

    // Questions that appeared because of an answer (race, after "Hispanic
    // or Latino?"): what the profile knows
    const known = new Set(fields.map(keyOf));
    for (const field of readFields().filter(f => f.type !== "file" && !known.has(keyOf(f)) && isEmpty(f))) {
      const value = profileValue(field)?.(profile);
      if (value && (await fill(field, value))) filled++;
    }

    for (const [field, value] of retry) {
      if (!field.el.isConnected || !isEmpty(field)) continue;
      if (await fill(field, value)) {
        filled++;
        const asked = questions.findIndex(q => q.field === field);
        if (asked >= 0) questions.splice(asked, 1);
      }
    }

    const answered = new Set();
    // Greenhouse and Lever: asked even without questions, so the app knows
    // this job and records it when the site says thanks
    let alreadySent = false;
    if (questions.length || onGreenhouse || onLever) {
      if (questions.length) status(`Answering ${questions.length} question(s)…`);
      const result = await send({
        type: "pg-answers",
        url: pageAddress(),
        title: document.title,
        questions: questions.map(({ field, ...q }) => q)
      });

      if (result.error) {
        status(`❌ ${result.error}`);
      } else {
        alreadySent = result.submitted === true;
        for (const answer of result.answers) {
          const q = questions.find(q => q.id === answer.id);
          if (q && answer.value && (await fill(q.field, answer.value))) {
            await numberOnlyIfRefused(q.field, answer.value);
            filled++;
            answered.add(q.id);
            if (answer.source === "AI") markDraft(q.field);
          }
        }
      }
      // Questions still empty: learn what the user types there
      learnWhenSent(
        questions
          .filter(q => !answered.has(q.id))
          .map(q => ({
            label: q.label,
            type: q.type,
            options: q.options,
            // Read again: the site may have re-drawn the field
            read: () => {
              const now = readFields().find(f => f.id === q.id && f.type === q.field.type);
              return now ? valueOf(now) : "";
            }
          }))
      );
    }

    const finalFields = readFields();
    const missing = outlineMissing(finalFields);

    // No form here but frames on the page: a frame may hold it (it tells
    // this page, which then hides its box)
    if (!finalFields.length && window === window.top && document.querySelector("iframe")) {
      status("Looking for the form inside this page's frames…");
      for (let waited = 0; waited < 4000 && !frameHasForm; waited += 250) await sleep(250);
      if (frameHasForm) return;
    }

    // Field structure (labels and types, never values) for the bot log
    send({
      type: "pg-log",
      url: pageAddress(),
      fields: finalFields.length
        ? finalFields.map(f => ({
            label: f.label.slice(0, 80),
            type: f.type,
            required: f.required,
            empty: isEmpty(f)
          }))
        : [{ label: noFieldsNote(), type: "note", required: false, empty: true }]
    });
    if (finalFields.length) {
      try {
        reportFilled(finalFields, had);
      } catch (error) {
        console.log("CS Basher report:", error.message);
      }
    }
    const drafted = finalFields.filter(f => drafts.has(draftKey(f))).length;
    status(
      (alreadySent ? "⚠️ You already applied to this job. Don't send it twice.\n" : "") +
        `${filled} field(s) filled.` +
        (resumeDialog() ? "\nCheck the resume dialog and finish the upload." : "") +
        (drafted
          ? `\n🟨 ${drafted} in yellow: AI drafts, or text to check. Read them, change anything.`
          : "") +
        (missing ? "\nFill the red fields, check the page, then submit." : "\nCheck the page, then submit.") +
        '\nAfter submitting, press "I submitted this".'
    );
  }

  // Why a page showed no fields at all, for the bot log (counts and
  // button labels only, never values)
  function noFieldsNote() {
    const frames = document.querySelectorAll("iframe").length;
    const uploads = deepAll(document, "button, [role=button], a")
      .map(b => text(b))
      .filter(t => /upload|attach|resume|\bcv\b|apply/i.test(t) && t.length < 40)
      .slice(0, 5);
    return `No fields found: ${frames} frame(s); buttons: ${uploads.join(" / ") || "none"}`;
  }

  // Draws a red line around empty required fields and a yellow one around AI answers
  function outlineMissing(fields = readFields()) {
    const missing = [];
    for (const field of fields) {
      const empty = field.required && isEmpty(field);
      const draft = !isEmpty(field) && drafts.has(draftKey(field));
      if (field.box?.style) {
        field.box.style.outline = empty ? "2px solid #dc2626" : draft ? "2px solid #eab308" : "";
        field.box.style.outlineOffset = empty || draft ? "2px" : "";
      }
      if (empty) missing.push({ label: field.label.slice(0, 80), box: field.box || field.el });
    }
    const upload = resumeButton();
    if (
      upload &&
      !fields.some(f => f.type === "file" && /resume|\bcv\b/i.test(f.label)) &&
      !resumeDialog()?.querySelector("input[type=file]")?.files?.length
    ) {
      missing.push({ label: "Check resume upload", box: upload });
    }
    window.__jobHunterCommon.showMissing(panel.querySelector('[data-jh="missing"]'), missing);
    return missing.length;
  }

  let busy = false;
  // A frame on this page reported that it holds the form
  let frameHasForm = false;

  // Starts filling, and never twice at the same time
  async function run() {
    if (busy) return;
    busy = true;
    try {
      status("Filling this page…");
      await fillPage();
    } catch (error) {
      status(`❌ ${error.message}`);
    } finally {
      busy = false;
    }
  }

  panel.querySelector('[data-jh="fill"]').addEventListener("click", run);

  window.__jobHunterPage = { run };

  // A form in a frame tells the page around it, which then hides its
  // own "no fields" box
  window.addEventListener("message", event => {
    if (event.data?.jhFrameForm && window === window.top && !readFields().length) {
      panel.remove();
      frameHasForm = true;
    }
  });

  // Started in every frame of the tab: a frame (ads, captcha, chat)
  // shows the panel only when it holds a form (2+ fields or a file box)
  const holdsForm = () => {
    const f = readFields();
    return f.length >= 2 || f.some(x => x.type === "file");
  };
  (async () => {
    // What the app prepared goes in first (greenhouse-fill.js)
    for (let waited = 0; window.__jhGreenhouse === "working" && waited < 60000; waited += 250)
      await sleep(250);
    if (window !== window.top) {
      for (let waited = 0; !holdsForm(); waited += 500) {
        if (waited >= 3000) return;
        await sleep(500);
      }
      window.top.postMessage({ jhFrameForm: true }, "*");
    }
    window.__jobHunterCommon.mountPanel(panel);
    setInterval(() => {
      if (!busy && panel.isConnected) outlineMissing();
    }, 2000);
    run();
  })();
})();
