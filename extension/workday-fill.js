/*
 * Filling Workday forms
 *
 * In plain words: Workday applications have a sign-in and several pages. This script fills each
 * page. The user checks it and presses Next and Submit.
 */

// Workday: fills each application step in the user's own browser.
// Account details on the sign-in page, contact details, resume and
// questions on the steps; answers come from the local app. Required
// fields still empty are outlined in red. Never clicks Next, Sign
// In, Create Account or Submit: the user does.

(() => {
  if (window.__jobHunterWorkday) return;
  window.__jobHunterWorkday = true;

  const {
    send,
    sleep,
    visible,
    text,
    setValue,
    fillText,
    openListbox,
    closeListbox,
    pick,
    pickBest,
    clickChoice,
    labelOf,
    humanCheck,
    uploadFile,
    notEligible
  } = window.__jobHunterCommon;

  // A part of the page by the name Workday gives it
  const byId = (root, id) => root.querySelector(`[data-automation-id="${id}"]`);

  // ---------- panel ----------

  const panel = document.createElement("div");
  panel.setAttribute(
    "style",
    "position:fixed;bottom:16px;right:16px;z-index:2147483647;width:300px;" +
      "font:13px/1.4 system-ui,sans-serif;color:#111;background:#fff;max-height:70vh;overflow:auto;" +
      "border:2px solid #16a34a;border-radius:10px;box-shadow:0 4px 16px rgba(0,0,0,.25);padding:10px"
  );
  panel.innerHTML =
    '<div style="font-weight:700;margin-bottom:4px">🤖 CS Basher</div>' +
    '<div data-jh="status" style="white-space:pre-line"></div>' +
    '<div data-jh="verify" style="white-space:pre-line;margin-top:4px"></div>' +
    '<div data-jh="missing" style="white-space:pre-line;color:#dc2626;margin-top:4px"></div>' +
    '<button data-jh="fill" style="margin-top:6px;width:100%;padding:6px;border:0;border-radius:6px;' +
    'background:#16a34a;color:#fff;font-weight:600;cursor:pointer" title="Fills empty fields on this page again, e.g. after Workday added fields">Fill again</button>';
  window.__jobHunterCommon.mountPanel(panel);

  // Shows a message in the small panel on the page
  const status = message => {
    panel.querySelector('[data-jh="status"]').textContent = message;
  };
  // Shows how confirming the new account is going
  const verifyStatus = message => {
    panel.querySelector('[data-jh="verify"]').textContent = message;
  };
  panel.querySelector('[data-jh="fill"]').addEventListener("click", () => run(true));

  // ---------- low-level fill helpers ----------

  // Picks an option from a list, unless something is chosen already
  async function fillSelect(button, value, fuzzy = false, prefer = null) {
    if (!button || !value || !isEmptySelect(button)) return false;
    const options = await openListbox(button);
    const option = fuzzy ? pickBest(options, value, text, prefer) : pick(options, value);
    if (!option) {
      closeListbox(button);
      return false;
    }
    option.click();
    await sleep(300);
    return !isEmptySelect(button);
  }

  // True when nothing is chosen in a list
  const isEmptySelect = button => !text(button) || /^select one$/i.test(text(button));

  // Picks one of several choices
  function fillRadio(container, value) {
    const inputs = [...container.querySelectorAll('input[type="radio"]')];
    if (inputs.some(i => i.checked)) return false;
    const target = inputs.find(i => labelOf(i).toLowerCase() === value.toLowerCase());
    if (!target) return false;
    clickChoice(target);
    return target.checked;
  }

  // Ticks the box that fits best, when the wording is not exactly the same
  function fillCheckboxFuzzy(container, value, prefer = null) {
    const inputs = [...container.querySelectorAll('input[type="checkbox"]')];
    if (inputs.some(i => i.checked)) return false;
    const target = pickBest(inputs, value, labelOf, prefer);
    if (!target) return false;
    clickChoice(target);
    return target.checked;
  }

  // The open list's options. Workday marks a field's chosen value
  // ("United States of America (+1)" in Country Phone Code) the same
  // way: chosen values and anything inside another field are skipped,
  // or that field's value is read as this list (GitHub issue #3).
  // Options already showing before this field's list opened (another
  // field's list left open, e.g. Country) are skipped too: the picker
  // once read the Country list as "How did you hear" options.
  const shownOptions = () =>
    new Set(
      [...document.querySelectorAll('[data-automation-id="promptOption"], [role="option"]')].filter(visible)
    );
  // The options in Workday's search window, once they appear
  const promptOptions = async (ms, field = null, stale = null) => {
    for (let waited = 0; waited < ms; waited += 100) {
      const options = [
        ...document.querySelectorAll('[data-automation-id="promptOption"], [role="option"]')
      ].filter(o => {
        if (stale?.has(o)) return false;
        if (
          !visible(o) ||
          o.closest('[data-automation-id="selectedItem"], [data-automation-id="selectedItemList"]')
        )
          return false;
        const owner = o.closest('[data-automation-id^="formField-"]');
        return !owner || owner === field?.container;
      });
      if (options.length) return options;
      await sleep(100);
    }
    return [];
  };

  // Workday's popup picker ("How did you hear about us?", "Field of
  // Study"). The list is browsed first; if it shows nothing, the
  // value is searched. A category (e.g. "Social Network") is opened
  // when the value itself is not listed.
  const escape = () =>
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

  // Types the value into a prompt's search and picks the best match,
  // or the first result when firstResult is set
  async function searchPrompt(field, input, value, firstResult) {
    const stale = shownOptions();
    input.focus();
    input.click();
    setValue(input, value);
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true })
    );
    await sleep(300);
    const options = (await promptOptions(2500, field, stale)).filter(o => !/^no items|^back$/i.test(text(o)));
    const option = pickBest(options, value) || (firstResult ? options[0] : null);
    if (option) {
      option.click();
      await sleep(700);
    }
    escape();
    await sleep(200);
    return !isEmpty(field);
  }

  // Workday "prompt" (search list, sometimes with categories): browse
  // first (search = false), then type the value and search
  async function fillPrompt(field, value, categories = [], { search = false, firstResult = false } = {}) {
    const input = field.container.querySelector('input:not([type="hidden"])');
    if (!input || !value) return false;

    if (!search) {
      const stale = shownOptions();
      input.focus();
      input.click();
      let options = await promptOptions(1000, field, stale);
      for (let level = 0; level < 3 && isEmpty(field) && options.length; level++) {
        const option =
          pickBest(options, value) || categories.map(c => options.find(o => c.test(text(o)))).find(Boolean);
        if (!option) {
          // Option texts only (never values), to adjust the categories
          send({
            type: "wd-log",
            url: location.href,
            step: `options of ${field.label.slice(0, 25)}`,
            fields: options.slice(0, 20).map(o => ({
              label: text(o).slice(0, 40),
              type: "option",
              empty: false,
              required: false,
              options: []
            }))
          });
          break;
        }
        option.click();
        await sleep(700);
        options = await promptOptions(1500, field, stale);
      }
      escape();
      await sleep(200);
      if (!isEmpty(field)) return true;
    }

    return searchPrompt(field, input, value, firstResult);
  }

  // Month / day / year sections of a Workday date field; sections a
  // field does not have (e.g. day in "From") are skipped
  function fillDate(field, date) {
    const part = name => field.container.querySelector(`input[data-automation-id^="dateSection${name}"]`);
    const values = [
      [part("Month"), date.month && String(date.month).padStart(2, "0")],
      [part("Day"), date.day && String(date.day).padStart(2, "0")],
      [part("Year"), date.year && String(date.year)]
    ].filter(([input, value]) => input && value);
    for (const [input, value] of values) {
      input.focus();
      setValue(input, value);
    }
    return values.length > 0 && values.every(([input]) => input.value.trim());
  }

  // Ticks every box that is part of the answer
  function fillCheckboxes(container, value) {
    const wanted = value
      .split(/\s*;\s*|\n/)
      .map(v => v.trim().toLowerCase())
      .filter(Boolean);
    let changed = false;
    for (const input of container.querySelectorAll('input[type="checkbox"]')) {
      const label = labelOf(input).toLowerCase();
      if (!input.checked && wanted.includes(label)) {
        clickChoice(input);
        changed = true;
      }
    }
    return changed;
  }

  // ---------- reading the step ----------

  // One entry per form field: its container, label, control and type
  function readFields() {
    const containers = [...document.querySelectorAll('[data-automation-id^="formField-"]')].filter(visible);

    return containers
      .map(container => {
        const labelEl = container.querySelector('label, legend, [data-automation-id="formLabel"]');
        const rawLabel = text(labelEl) || container.getAttribute("data-automation-id").slice(10);
        const label = rawLabel.replace(/\s*\*\s*$/, "").trim();
        const required =
          /\*\s*$/.test(rawLabel) ||
          !!container.querySelector('[aria-required="true"], [required], abbr[title="required"]');

        const select = container.querySelector('button[aria-haspopup="listbox"]');
        const prompt = container.querySelector(
          '[data-automation-id="multiselectInputContainer"], [data-automation-id="searchBox"]'
        );
        const radios = container.querySelectorAll('input[type="radio"]');
        const checkboxes = container.querySelectorAll('input[type="checkbox"]');
        const textarea = container.querySelector("textarea");
        const input = container.querySelector(
          'input:not([type="radio"]):not([type="checkbox"]):not([type="file"]):not([type="hidden"])'
        );
        const file = container.querySelector('input[type="file"]');
        const date = container.querySelector('input[data-automation-id^="dateSection"]');

        let type = null;
        if (file) type = "file";
        else if (date) type = "date";
        else if (select) type = "select";
        else if (prompt) type = "prompt";
        else if (radios.length) type = "radio";
        else if (checkboxes.length) type = "checkbox";
        else if (textarea) type = "textarea";
        else if (input && !/date|month|year/i.test(input.getAttribute("data-automation-id") || ""))
          type = "text";

        return {
          id: container.getAttribute("data-automation-id"),
          container,
          label,
          required,
          type,
          control: select || textarea || input || file || null
        };
      })
      .filter(f => f.type);
  }

  // True when a field has no answer yet
  function isEmpty(field) {
    const c = field.container;
    switch (field.type) {
      case "select":
        return isEmptySelect(field.control);
      case "radio":
        return ![...c.querySelectorAll('input[type="radio"]')].some(i => i.checked);
      case "checkbox":
        return ![...c.querySelectorAll('input[type="checkbox"]')].some(i => i.checked);
      case "prompt":
        return !c.querySelector(
          '[data-automation-id="selectedItem"], [data-automation-id="selectedItemList"] li'
        );
      case "file":
        return !document.querySelector(
          '[data-automation-id="file-upload-item"], [data-automation-id="fileName"]'
        );
      case "date":
        return ![...c.querySelectorAll('input[data-automation-id^="dateSection"]')].some(i => i.value.trim());
      default:
        return !field.control?.value?.trim();
    }
  }

  // ---------- sign-in / create account ----------

  let accountFilledFor = "";

  // Tabs the extension opened ("Open next Workday jobs"): Apply,
  // Apply Manually, Create Account and Sign In are clicked too
  let managed = null;
  // True when the app opened this tab, so it may also press Apply and sign in
  const isManaged = async () => {
    if (managed === null) managed = (await send({ type: "wd-managed" })).managed === true;
    return managed;
  };

  // The account form's own button (not the "Sign In" in the header)
  function formButton(from, name, ids) {
    for (const id of ids) {
      const el = byId(document, id);
      if (visible(el)) {
        const filter = el.parentElement?.querySelector('[data-automation-id="click_filter"]');
        return visible(filter) ? filter : el;
      }
    }
    let area = from;
    for (let i = 0; i < 8 && area; i++, area = area.parentElement) {
      const match = [
        ...area.querySelectorAll('[data-automation-id="click_filter"], button, [role="button"], a')
      ]
        .filter(visible)
        .find(
          b =>
            b.getAttribute("data-automation-id") !== "utilityButtonSignIn" &&
            name.test(`${text(b)} ${b.getAttribute("aria-label") || ""}`)
        );
      if (match) return match;
    }
    return null;
  }

  // What Workday says went wrong with signing in
  const accountError = () =>
    [
      ...document.querySelectorAll(
        '[data-automation-id="errorMessage"], [data-automation-id="inputAlert"], [role="alert"]'
      )
    ]
      .filter(visible)
      .map(text)
      .join(" ");

  // Clicks Create Account / Sign In and handles the answer: an
  // existing account switches to Sign In, a missing one to Create
  // Account. At most three tries per tab.
  async function submitAccount(email, creating) {
    const tries = Number(sessionStorage.getItem("__jobHunterAccountTries") || 0);
    if (tries >= 3) {
      status("Could not sign in automatically. Please sign in yourself.");
      return;
    }
    if (humanCheck()) {
      status("Solve the check on the page, then click the button.");
      return;
    }

    const button = formButton(
      email,
      creating ? /create account/i : /^\s*sign in\s*$/i,
      creating ? ["createAccountSubmitButton"] : ["signInSubmitButton"]
    );
    if (!button) return;

    sessionStorage.setItem("__jobHunterAccountTries", String(tries + 1));
    await sleep(800);
    button.click();

    for (let waited = 0; waited < 8000; waited += 500) {
      await sleep(500);
      const error = accountError();
      if (!visible(email)) return;
      if (!error) continue;

      // Signed in before the emailed link was opened: the link is
      // looked up, then sign-in runs again (see maybeVerify)
      if (/verif|activat|confirm your/i.test(error)) {
        status("Waiting for Workday's verification email…");
        return;
      }

      if (creating && /already|exists|in use|registered/i.test(error)) {
        const link = byId(document, "signInLink") || formButton(email, /^\s*sign in\s*$/i, []);
        status("Account exists. Signing in…");
        accountFilledFor = "";
        link?.click();
        return;
      }
      if (!creating && /invalid|incorrect|wrong|not found|doesn.t exist/i.test(error)) {
        const link = byId(document, "createAccountLink") || formButton(email, /create account/i, []);
        if (tries === 0 && link) {
          status("No account yet. Creating one…");
          accountFilledFor = "";
          link.click();
        } else {
          status(
            "Sign-in failed: this account's password differs from the app's. Use Forgot Password or sign in yourself."
          );
        }
        return;
      }
      status(`Workday says: ${error.slice(0, 150)}`);
      return;
    }
  }

  // Fills in the email and password for this company's site
  async function fillAccount() {
    const email = byId(document, "email");
    const password = byId(document, "password");
    if (!visible(email) || !visible(password)) return false;

    // Once per form (sign in and create account are separate forms)
    const form = `${location.href}|${visible(byId(document, "verifyPassword"))}`;
    if (accountFilledFor === form) return true;
    accountFilledFor = form;

    const account = await send({ type: "wd-account", host: location.hostname });
    if (account.error) {
      status(`❌ ${account.error}`);
      return true;
    }

    fillText(email, account.email);
    fillText(password, account.password);
    const verify = byId(document, "verifyPassword");
    const creating = visible(verify);
    if (creating) fillText(verify, account.password);

    // Terms of the account: only with the user's standing opt-in
    const terms = byId(document, "createAccountCheckbox");
    if (creating && terms && !terms.checked && account.acceptAgreements) terms.click();

    if (await isManaged()) {
      status(creating ? "Creating your account…" : "Signing in…");
      await submitAccount(email, creating);
      return true;
    }

    status(
      creating
        ? "Account details filled.\nClick Create Account. If Workday emails a verification link, it is opened for you; then sign in here."
        : "Sign-in details filled.\nClick Sign In."
    );
    return true;
  }

  // Job page and "Start your application" dialog (managed tabs only)
  const clickedStart = new Set();

  // Goes from the job page to the application form
  async function startApplication() {
    if (!(await isManaged())) return false;
    // Job page that asks for a clearance or citizenship: don't apply,
    // unless the user looks for those jobs too
    const reason = byId(document, "adventureButton") && notEligible();
    if (reason && (await send({ type: "wd-profile" })).hideClearance !== false) {
      status(`⛔ Skip this job: it asks for "${reason}". Close this tab.`);
      return true;
    }
    for (const id of ["applyManually", "adventureButton"]) {
      const button = byId(document, id);
      const key = `${location.pathname}|${id}`;
      if (visible(button) && !clickedStart.has(key)) {
        clickedStart.add(key);
        status(id === "applyManually" ? "Choosing Apply Manually…" : "Clicking Apply…");
        await sleep(1000);
        button.click();
        return true;
      }
    }
    return false;
  }

  // After the user clicks Create Account, the verification email is
  // looked up in Gmail (when connected) and its link opened in a
  // background tab
  document.addEventListener(
    "click",
    event => {
      const el = event.target.closest?.(
        '[data-automation-id="createAccountSubmitButton"], [data-automation-id="click_filter"], button'
      );
      const label = el ? `${text(el)} ${el.getAttribute("aria-label") || ""}` : "";
      if (/create account/i.test(label) && visible(byId(document, "verifyPassword"))) {
        sessionStorage.setItem("__jobHunterCreatedAt", String(Date.now()));
      }
    },
    true
  );

  let verifying = false;

  // Confirms a new account with the link Workday sends by email
  async function maybeVerify() {
    const since = Number(sessionStorage.getItem("__jobHunterCreatedAt"));
    // Wait until the create-account form is gone (it was accepted)
    if (!since || verifying || visible(byId(document, "verifyPassword"))) return;

    verifying = true;
    sessionStorage.removeItem("__jobHunterCreatedAt");
    verifyStatus("📧 Looking for Workday's verification email…");

    const result = await send({ type: "wd-verify", since });
    // Sign in again now that the account is verified
    if (result.verified) accountFilledFor = "";
    verifyStatus(
      result.verified
        ? "✅ Email verified. Signing in…"
        : result.error
          ? `Verification: ${result.error}`
          : `No verification email found (${result.reason || "none"}). If Workday asks, open the link in your email.`
    );
    verifying = false;
  }

  // ---------- application steps ----------

  const STANDARD = [
    [/^(legal )?first name|^given name/i, p => p.firstName],
    [/^(legal )?last name|^family name|^surname/i, p => p.lastName],
    [/^address line 1|^street/i, p => p.address.street],
    [/^address line 2/i, p => p.address.apartment],
    [/^city|^town/i, p => p.address.city],
    [/^postal code|^zip/i, p => p.address.zipCode],
    [/^email/i, p => p.email],
    [/^phone number/i, p => p.phone.replace(/\D/g, "").replace(/^1(\d{10})$/, "$1")],
    [/^state|^province/i, p => p.address.state],
    [/^phone device type|^phone type/i, () => "Mobile"],
    [/^(home )?county/i, p => p.address.county],
    [/^country$|^country\/region/i, p => p.address.country],
    [/linkedin/i, p => p.linkedin]
  ];

  const HEARD = /how did you (?:first )?(?:hear|learn|find)|^source\b/i;

  // "How did you hear": often a category first ("Social Media",
  // "Job Board"), then the source itself in a second field
  // Where a source like "LinkedIn" is listed, most specific first
  const SOURCE_CATEGORIES = [
    /linked\s*in/i,
    /social/i,
    /job (?:board|site|posting)/i,
    /online|internet|website|web/i
  ];

  // "How did you hear about us?": first a group, then the exact source
  async function fillHeardAbout(field, value) {
    if (field.type === "prompt") return fillPrompt(field, value, SOURCE_CATEGORIES, { firstResult: true });

    const before = new Set(readFields().map(f => f.id));
    const options = await openListbox(field.control);
    const categories = SOURCE_CATEGORIES;
    const option =
      pickBest(options, value) || categories.map(c => options.find(o => c.test(text(o)))).find(Boolean);

    if (!option) {
      closeListbox(field.control);
      return false;
    }
    option.click();
    await sleep(1200);

    // Second step that appeared after the category
    for (const next of readFields().filter(f => !before.has(f.id) && isEmpty(f))) {
      if (next.type === "select") await fillSelect(next.control, value, true);
      else if (next.type === "prompt") await fillPrompt(next, value);
      else if (next.type === "text" || next.type === "textarea") fillText(next.control, value);
    }

    return !isEmpty(field);
  }

  const MONTHS = [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december"
  ];
  // The number of a month ("August" becomes 8)
  const month = name => MONTHS.indexOf(String(name || "").toLowerCase()) + 1 || null;

  // Fields inside the Education section of "My Experience"
  // By section ID, or by the nearest section heading above the field
  // ("Education 1" vs "Work Experience 1")
  // The nearest section heading above a field, e.g. "Work Experience 1"
  function sectionHeading(field) {
    let heading = null;
    for (const h of document.querySelectorAll("h2, h3, h4, legend, [role='heading']")) {
      if (
        h.compareDocumentPosition(field.container) & Node.DOCUMENT_POSITION_FOLLOWING &&
        visible(h) &&
        /education|work experience|languages|skills|websites|resume/i.test(text(h))
      ) {
        heading = h;
      }
    }
    return text(heading);
  }

  // True for a field in the education section
  function inEducation(field) {
    if (/ducation/i.test(field.id) || field.container.closest('[data-automation-id*="ducation"]'))
      return true;
    return /education/i.test(sectionHeading(field));
  }

  // Fields of the first "Work Experience" block (the profile has the
  // latest job only; "Work Experience 2" and later are left alone)
  function inWorkExperience(field) {
    const heading = sectionHeading(field);
    const section = field.container.closest('[data-automation-id*="workExperience"]');
    if (!section && !/work experience/i.test(heading)) return false;
    const number = /work experience\s*(\d+)/i.exec(heading)?.[1];
    return !number || number === "1";
  }

  // The latest job from the profile for one Work Experience field
  function workValue(field, e) {
    if (!e?.company) return null;
    const label = field.label;
    if (field.type === "date") {
      if (/^from|start/i.test(label)) return { month: month(e.startMonth), year: e.startYear };
      if (/^to\b|end/i.test(label) && !e.current) return { month: month(e.endMonth), year: e.endYear };
      return null;
    }
    if (field.type === "checkbox")
      return /currently work/i.test(label + " " + text(field.container)) && e.current ? "check" : null;
    if (/job title|position|^title/i.test(label)) return e.title;
    if (/company|employer/i.test(label)) return e.company;
    return null;
  }

  // The school detail that belongs in this field
  function educationValue(field, e) {
    if (!e) return null;
    const label = field.label;
    if (field.type === "date") {
      if (/^from|start/i.test(label)) return { month: month(e.startMonth), year: e.startYear };
      if (/^to\b|end|graduat|expected|actual/i.test(label))
        return { month: month(e.graduationMonth), year: e.graduationYear };
      return null;
    }
    if (/field of study|major|discipline/i.test(label)) return e.major;
    if (/school|university|college|institution/i.test(label)) return e.university;
    if (/degree/i.test(label)) return e.degree;
    return null;
  }

  let profile = null;
  let resume = null;

  // Adds the resume, once
  async function uploadResume(fields) {
    const field = fields.find(f => f.type === "file");
    if (!field || !isEmpty(field)) return 0;

    resume = resume || (await send({ type: "wd-resume" }));
    if (resume.error) return 0;

    uploadFile(field.control, resume);
    await sleep(2500);
    return isEmpty(field) ? 0 : 1;
  }

  // Fills the page that is open now
  async function fillStep() {
    profile = profile || (await send({ type: "wd-profile" }));
    if (profile.error) {
      status(`❌ ${profile.error}`);
      return;
    }

    let fields = readFields();
    let filled = await uploadResume(fields);
    if (filled) fields = readFields();

    const questions = [];

    // Voluntary self-identification from the profile; the disability
    // form (name, date, one box) at the user's request
    const eeo = profile.eeo || {};
    const disabilityPage = /self.?identification of disability|disability status|have a disability/i.test(
      text(document.body)
    );

    for (let field of fields.filter(isEmpty)) {
      // Workday redraws parts of a step after a choice (Country redraws
      // the name and phone sections): a field no longer on the page is
      // read again, or its answer would go into a box nobody sees
      if (!field.container.isConnected) {
        field = readFields().find(f => f.id === field.id);
        if (!field || !isEmpty(field)) continue;
      }
      let ok = false;
      let handled = true;
      let education = null;
      let work = null;

      if (/hispanic|latin[oa]/i.test(field.label) && eeo.hispanicEthnicity) {
        ok =
          field.type === "select"
            ? await fillSelect(field.control, eeo.hispanicEthnicity, true)
            : fillRadio(field.container, eeo.hispanicEthnicity);
      } else if (/ethnicity|\brace\b/i.test(field.label) && eeo.race) {
        const value = /^yes/i.test(eeo.hispanicEthnicity || "") ? "Hispanic or Latino" : eeo.race;
        ok =
          field.type === "select"
            ? await fillSelect(field.control, value, true)
            : fillCheckboxFuzzy(field.container, value);
      } else if (/gender|\bsex\b/i.test(field.label) && eeo.gender) {
        ok =
          field.type === "select"
            ? await fillSelect(field.control, eeo.gender, true)
            : fillRadio(field.container, eeo.gender);
      } else if (/veteran/i.test(field.label) && eeo.veteranStatus) {
        // "not a protected veteran" must never become "a veteran
        // but not a protected veteran"
        const prefer = /not a (?:protected )?veteran/i.test(eeo.veteranStatus)
          ? /^(?:i am )?not a (?:protected )?veteran/i
          : null;
        ok =
          field.type === "select"
            ? await fillSelect(field.control, eeo.veteranStatus, true, prefer)
            : fillCheckboxFuzzy(field.container, eeo.veteranStatus, prefer);
      } else if (
        field.type === "checkbox" &&
        eeo.disabilityStatus &&
        [...field.container.querySelectorAll('input[type="checkbox"]')].some(i =>
          /disabilit/i.test(labelOf(i))
        )
      ) {
        const answer = eeo.disabilityStatus;
        const prefer = /^no\b/i.test(answer)
          ? /^no\b/i
          : /^yes\b/i.test(answer)
            ? /^yes\b/i
            : /not (?:want|wish)/i;
        ok = fillCheckboxFuzzy(field.container, answer, prefer);
      } else if (disabilityPage && /^name$/i.test(field.label) && field.type === "text") {
        ok = fillText(field.control, `${profile.firstName} ${profile.lastName}`);
      } else if (disabilityPage && field.type === "date" && /date/i.test(field.label)) {
        const today = new Date();
        ok = fillDate(field, {
          month: today.getMonth() + 1,
          day: today.getDate(),
          year: today.getFullYear()
        });
      } else if (
        HEARD.test(field.label) &&
        profile.heardAbout &&
        (field.type === "select" || field.type === "prompt")
      ) {
        ok = await fillHeardAbout(field, profile.heardAbout);
      } else if (inWorkExperience(field) && (work = workValue(field, profile.employment))) {
        if (field.type === "date") ok = fillDate(field, work);
        else if (field.type === "checkbox") {
          const box = field.container.querySelector('input[type="checkbox"]');
          clickChoice(box);
          ok = box.checked;
        } else if (field.type === "text") ok = fillText(field.control, work);
        else handled = false;
      } else if (inEducation(field) && (education = educationValue(field, profile.education))) {
        ok =
          field.type === "date"
            ? fillDate(field, education)
            : field.type === "prompt"
              ? await fillPrompt(field, education, [], {
                  search: true,
                  firstResult: /field of study|major|discipline/i.test(field.label)
                })
              : field.type === "select"
                ? await fillSelect(field.control, education, true)
                : fillText(field.control, education);
      } else {
        handled = false;
      }

      if (handled) {
        if (ok) filled++;
        continue;
      }

      const standard = STANDARD.find(([pattern]) => pattern.test(field.label));
      const value = standard?.[1](profile);

      if (standard) {
        if (!value) continue;
        // Phone type lists say "Mobile", "Cell" or "Mobile Phone"
        const ok =
          field.type === "select"
            ? (await fillSelect(field.control, value)) ||
              (/phone/i.test(field.label) && (await fillSelect(field.control, value, true, /mobile|cell/i)))
            : fillText(field.control, value);
        if (ok) filled++;
        continue;
      }

      if (field.type === "file" || field.type === "prompt" || field.type === "date") continue;

      let options = [];
      if (field.type === "select") {
        options = (await openListbox(field.control)).map(text).filter(o => o && !/^select one$/i.test(o));
        closeListbox(field.control);
        await sleep(150);
      } else if (field.type === "radio" || field.type === "checkbox") {
        options = [...field.container.querySelectorAll(`input[type="${field.type}"]`)]
          .map(labelOf)
          .filter(Boolean);
      }

      questions.push({
        field,
        id: field.id,
        label: field.label,
        type: field.type,
        options,
        required: field.required
      });
    }

    if (questions.length) {
      status(`Answering ${questions.length} question(s)…`);
      const result = await send({
        type: "wd-answers",
        url: location.href,
        title: document.title,
        questions: questions.map(({ field, ...q }) => q)
      });

      if (result.error) {
        status(`❌ ${result.error}`);
      } else {
        for (const answer of result.answers) {
          const q = questions.find(q => q.id === answer.id);
          if (!q || !answer.value) continue;
          if (!q.field.container.isConnected) q.field = readFields().find(f => f.id === q.id) || q.field;
          let ok = false;
          if (q.type === "select") ok = await fillSelect(q.field.control, answer.value);
          else if (q.type === "radio") ok = fillRadio(q.field.container, answer.value);
          else if (q.type === "checkbox") ok = fillCheckboxes(q.field.container, answer.value);
          else ok = fillText(q.field.control, answer.value);
          if (ok) {
            filled++;
            q.done = true;
          }
          if (ok && answer.source === "AI") markDraft(q.field);
        }
      }
      // Questions still empty: learn what the user types (sent at Next / Submit)
      window.__jobHunterCommon.learnWhenSent(
        questions
          .filter(q => !q.done)
          .map(q => ({
            label: q.label,
            type: q.type,
            options: q.options,
            read: () => {
              const now = readFields().find(f => f.id === q.id);
              if (!now || isEmpty(now)) return "";
              if (now.type === "radio" || now.type === "checkbox") {
                return [...now.container.querySelectorAll(`input[type="${now.type}"]`)]
                  .filter(i => i.checked)
                  .map(labelOf)
                  .join("; ");
              }
              return now.type === "select" ? text(now.control) : now.control?.value?.trim() || "";
            }
          }))
      );
    }

    const missing = outlineMissing();
    const drafted = readFields().filter(f => drafts.has(f.id) && !isEmpty(f)).length;
    status(
      `${stepName() || "This step"}: ${filled} field(s) filled.` +
        (drafted ? `\n🟨 ${drafted} in yellow: AI drafts. Read them, change anything.` : "") +
        (missing
          ? "\nFill the red fields, then click Next."
          : "\nCheck the page, then click Next (or Submit on Review).")
    );

    // Field structure for the bot log (labels and types, no values)
    send({
      type: "wd-log",
      url: location.href,
      step: stepName(),
      fields: readFields().map(f => ({
        label: f.label.slice(0, 80),
        type: f.type,
        required: f.required,
        empty: isEmpty(f),
        options: ["radio", "checkbox"].includes(f.type)
          ? [...f.container.querySelectorAll(`input[type="${f.type}"]`)].map(i => labelOf(i).slice(0, 50))
          : []
      }))
    });
  }

  // The user clicks Next and Submit: the extension never does

  // Review page (read-only summary with Submit)
  const submitButton = () =>
    [
      ...document.querySelectorAll(
        '[data-automation-id="pageFooterNextButton"], [data-automation-id="bottom-navigation-next-button"], button'
      )
    ]
      .filter(visible)
      .find(b => /^submit$/i.test(text(b))) || null;

  // Fields an AI draft filled (by id): outlined in yellow until the
  // user changes them
  const drafts = new Set();
  // Marks an answer from the AI, until the user changes it
  function markDraft(field) {
    drafts.add(field.id);
    const clear = () => {
      drafts.delete(field.id);
      outlineMissing();
    };
    field.container.addEventListener("input", clear, { once: true });
    field.container.addEventListener("change", clear, { once: true });
  }

  // Red outline and a list for required fields that are still empty;
  // yellow for AI drafts
  function outlineMissing() {
    const missing = [];
    for (const field of readFields()) {
      const empty = field.required && isEmpty(field);
      const draft = !empty && drafts.has(field.id) && !isEmpty(field);
      field.container.style.outline = empty ? "2px solid #dc2626" : draft ? "2px solid #eab308" : "";
      field.container.style.outlineOffset = empty || draft ? "3px" : "";
      if (empty) missing.push({ label: field.label, box: field.container });
    }
    window.__jobHunterCommon.showMissing(panel.querySelector('[data-jh="missing"]'), missing);
    return missing.length;
  }

  // The name of the page, such as "My Experience"
  const stepName = () =>
    text(byId(document, "progressBarActiveStep")).replace(/^current step \d+ of \d+\s*/i, "");

  // ---------- submission ----------

  // Remember the job while applying; the confirmation page may not
  // show the job URL
  if (/\/apply(\/|$)/.test(location.pathname) || /\/job\/|\/details\//.test(location.pathname)) {
    sessionStorage.setItem("__jobHunterJobUrl", location.href);
  }

  let reported = false;

  // Sees the "application submitted" message and tells the app
  function checkSubmitted() {
    if (reported || byId(document, "progressBar")) return;
    if (
      !/application (?:was |has been )?submitted|you(?:'ve| have) (?:successfully )?applied|thank you for (?:applying|your application)/i.test(
        text(document.body)
      )
    )
      return;

    const jobUrl = sessionStorage.getItem("__jobHunterJobUrl");
    if (!jobUrl) return;

    reported = true;
    send({ type: "submitted-url", url: jobUrl }).then(r => {
      status(
        r?.ok
          ? "🎉 Recorded as submitted."
          : "Submitted. The app could not match this job; add it in the app: Applications → 'Applied to jobs without the app?'."
      );
    });
  }

  // ---------- driver ----------

  let busy = false;
  let lastStep = "";

  // Decides what this page needs: start, sign in or fill
  async function run(force) {
    // Done: keep the confirmation message
    if (busy || reported) return;
    busy = true;
    try {
      if (await startApplication()) return;
      if (await fillAccount()) return;

      // Review page (read-only summary with Submit)
      if (submitButton() && /review/i.test(stepName() || "review")) {
        status("Review: check every step, then click Submit yourself.");
        return;
      }

      const fields = readFields();
      const step = `${location.pathname}|${stepName()}|${fields.length}`;

      if (!fields.length) {
        status(
          byId(document, "adventureButton")
            ? "Click Apply, then Apply Manually."
            : "Waiting for an application step…"
        );
        return;
      }

      if (force || step !== lastStep) {
        lastStep = step;
        status(`Filling ${stepName() || "this step"}…`);
        await fillStep();
      } else {
        outlineMissing();
      }
    } catch (error) {
      status(`❌ ${error.message}`);
    } finally {
      busy = false;
    }
  }

  // Workday is a single-page app: steps change without a page load
  setInterval(() => {
    checkSubmitted();
    maybeVerify();
    run(false);
  }, 2000);
  run(false);
})();
