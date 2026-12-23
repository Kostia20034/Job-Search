/*
 * Automatic checks: the form filler
 *
 * In plain words: opens example application forms in a real browser and checks that the Chrome
 * extension fills them correctly and never presses Submit.
 */

// The Chrome extension's page filler on a test page shaped like real
// company sites (Avature). Runs in Playwright's Chromium.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { readFile } from "node:fs/promises";

const common = await readFile(new URL("../../extension/common.js", import.meta.url), "utf8");
const pageFill = await readFile(new URL("../../extension/page-fill.js", import.meta.url), "utf8");

const PROFILE = {
  firstName: "J",
  lastName: "D",
  email: "j@x.com",
  phone: "3125550100",
  linkedin: "https://www.linkedin.com/in/j",
  address: {},
  education: {
    university: "Example University",
    startMonth: "August",
    startYear: 2023,
    graduationMonth: "May",
    graduationYear: 2027
  },
  employment: {
    company: "Initech",
    title: "Software Intern",
    startMonth: "June",
    startYear: 2025,
    endMonth: "August",
    endYear: 2025,
    current: false
  },
  eeo: { gender: "Male", disabilityStatus: "No, I do not have a disability and have not had one in the past" }
};

const FORM = `<form>
<label for="fn">First Name *</label><input id="fn" required><label for="ln">Last Name *</label><input id="ln" required>
<label for="em">Email *</label><input id="em" required><label for="li">LinkedIn Profile</label><input id="li">
<label for="cv">Resume/CV *</label><input id="cv" type="file" required>
<label for="g">Gender</label><select id="g"><option value="">Select...</option><option value="m">Male</option><option value="f">Female</option></select>
<label for="ce">Current Employer</label><input id="ce">
<label for="pw">Have you previously worked for Acme? * Select an option</label><select id="pw" required><option value="">Select an option</option></select>
<label for="auth">Are you legally authorized to work in the US? *</label>
<span><select id="auth" style="display:none" required><option value="">Choose</option><option value="1">Yes</option><option value="0">No</option></select><span>Choose</span></span>
<h3>Education</h3><label for="es">Start date</label><input id="es" placeholder="MM/YYYY"><label for="ee">End date</label><input id="ee" placeholder="MM/YYYY">
<h3>Work Experience</h3><label for="co">Company</label><input id="co"><label for="pt">Position title</label><input id="pt">
<label for="ws">Start Date</label><input id="ws" type="month"><label for="we">End date</label><input id="we" placeholder="MM/YYYY">
<fieldset><legend>Please check one of the boxes below: *</legend>
 <label><input type="radio" name="dis" value="y">Yes, I have a disability, or have had one in the past</label>
 <label><input type="radio" name="dis" value="n">No, I don't have a disability and have not had one in the past</label>
 <label><input type="radio" name="dis" value="x">I do not want to answer</label></fieldset>
<label><input type="checkbox" id="consent" required> I agree to the privacy policy *</label>
</form>
<script>
 document.getElementById("pw").addEventListener("mousedown", e => { const s = e.target; if (s.options.length < 2) { s.add(new Option("Yes", "y")); s.add(new Option("No", "n")); } });
 window.sent = [];
 window.chrome = { runtime: { sendMessage: (m, cb) => setTimeout(() => cb(
  m.type === "pg-profile" ? ${JSON.stringify(PROFILE)} :
  m.type === "pg-resume" ? { base64: btoa("%PDF-1.4"), name: "resume.pdf" } :
  m.type === "pg-answers" ? (sent = m.questions, { answers: [{ id: "pw", value: "No" }, { id: "auth", value: "Yes" }], unanswered: [] }) : { ok: true }), 10) } };
</script>`;

// Greenhouse and Workday pages get common.js when they open, page-fill.js
// on the click: after an update the helpers on the page can be older
test("Fill this page replaces older helpers left on the page", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route("https://careers.acme.com/**", r => r.fulfill({ contentType: "text/html", body: FORM }));
    await page.goto("https://careers.acme.com/apply");
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addScriptTag({
      content: common.replace("text, labelText, setValue", "text, setValue") + "\n// an older version"
    });
    await page.evaluate(() => {
      delete window.__jobHunterCommon.code;
    });
    await page.addScriptTag({ content: common });
    await page.evaluate(() => {
      window.first = window.__jobHunterCommon;
    });
    // The same version again keeps what it already remembers
    await page.addScriptTag({ content: common });
    assert.equal(await page.evaluate(() => window.first === window.__jobHunterCommon), true);
    await page.addScriptTag({ content: pageFill });
    await page
      .waitForFunction(() => document.getElementById("fn").value === "J", null, { timeout: 8000 })
      .catch(() => {});
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => document.getElementById("fn").value), "J");
  } finally {
    await browser.close();
  }
});

test("Fill this page on a company form", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route("https://careers.acme.com/**", r => r.fulfill({ contentType: "text/html", body: FORM }));
    await page.goto("https://careers.acme.com/apply");
    await page.addScriptTag({ content: common });
    await page.addScriptTag({ content: pageFill });
    await page.waitForFunction(
      () =>
        /filled/.test(
          document.getElementById("jh-host")?.shadowRoot?.querySelector('[data-jh="status"]')?.textContent ||
            ""
        ),
      null,
      { timeout: 15000 }
    );

    const state = await page.evaluate(() => {
      const v = id => document.getElementById(id).value;
      return {
        first: v("fn"),
        email: v("em"),
        linkedin: v("li"),
        resume: document.getElementById("cv").files[0]?.name,
        gender: v("g"),
        currentEmployer: v("ce"),
        previouslyWorked: v("pw"),
        authorized: v("auth"),
        eduStart: v("es"),
        eduEnd: v("ee"),
        company: v("co"),
        title: v("pt"),
        workStart: v("ws"),
        workEnd: v("we"),
        disability: document.querySelector('input[name="dis"]:checked')?.value,
        consent: document.getElementById("consent").checked,
        asked: sent.map(q => q.label),
        missing: [
          ...document.getElementById("jh-host").shadowRoot.querySelector('[data-jh="missing"]').children
        ]
          .map(d => d.textContent)
          .join("\n")
      };
    });

    assert.deepEqual(state, {
      first: "J",
      email: "j@x.com",
      linkedin: "https://www.linkedin.com/in/j",
      resume: "resume.pdf",
      gender: "m",
      currentEmployer: "",
      previouslyWorked: "n",
      authorized: "1",
      eduStart: "08/2023",
      eduEnd: "05/2027",
      company: "Initech",
      title: "Software Intern",
      workStart: "2025-06",
      workEnd: "08/2025",
      disability: "n",
      consent: false,
      asked: [
        "Have you previously worked for Acme?",
        "Are you legally authorized to work in the US?",
        "I agree to the privacy policy"
      ],
      missing: "Still empty (1): go to the first ↓\n• I agree to the privacy policy"
    });

    // A click on a "Still empty" line goes to that field
    await page.evaluate(() =>
      document.getElementById("jh-host").shadowRoot.querySelector('[data-jh="missing"]').children[1].click()
    );
    await page.waitForFunction(() => document.activeElement?.id === "consent", null, { timeout: 3000 });
  } finally {
    await browser.close();
  }
});

test("Fill this page warns on citizenship-only jobs", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route("https://careers.acme.com/**", r =>
      r.fulfill({ contentType: "text/html", body: `<p>Applicants must be a U.S. citizen.</p>${FORM}` })
    );
    await page.goto("https://careers.acme.com/apply");
    await page.addScriptTag({ content: common });
    await page.addScriptTag({ content: pageFill });
    await page.waitForTimeout(1000);
    assert.match(await page.locator('[data-jh="status"]').innerText(), /must be a U\.S\. citizen/);
    assert.equal(await page.inputValue("#fn"), "");
  } finally {
    await browser.close();
  }
});

// SAP SuccessFactors style: Yes/No as role="radio" elements and as
// toggle buttons (aria-pressed), no real inputs
test("Fill this page answers styled Yes/No choices", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const body = `<form><label for="fn">First Name *</label><input id="fn"><label for="ln">Last Name *</label><input id="ln"><label for="em">Email *</label><input id="em">
<div class="question"><span class="label">* I am authorized to work in the US.</span>
  <div role="radiogroup"><div role="radio" aria-checked="false" tabindex="0"><span>Yes</span></div><div role="radio" aria-checked="false" tabindex="0"><span>No</span></div></div></div>
<div class="question"><span class="label">* Would you require sponsorship?</span>
  <div><button type="button" aria-pressed="false">Yes</button><button type="button" aria-pressed="false">No</button></div></div>
</form>
<script>
  for (const el of document.querySelectorAll('[role="radio"]')) el.addEventListener("click", () => {
    for (const other of el.parentElement.children) other.setAttribute("aria-checked", String(other === el)); });
  for (const el of document.querySelectorAll("button[aria-pressed]")) el.addEventListener("click", () => {
    for (const other of el.parentElement.children) other.setAttribute("aria-pressed", String(other === el)); });
  window.sent = [];
  window.chrome = { runtime: { sendMessage: (m, cb) => setTimeout(() => cb(
    m.type === "pg-profile" ? ${JSON.stringify(PROFILE)} :
    m.type === "pg-answers" ? (sent = m.questions, { answers: m.questions.map(q => ({ id: q.id, value: /authorized/.test(q.label) ? "Yes" : "No" })), unanswered: [] }) : { ok: true }), 10) } };
</script>`;
    await page.route("https://careers.acme.com/**", r => r.fulfill({ contentType: "text/html", body }));
    await page.goto("https://careers.acme.com/apply");
    await page.addScriptTag({ content: common });
    await page.addScriptTag({ content: pageFill });
    await page.waitForFunction(
      () =>
        /filled/.test(
          document.getElementById("jh-host")?.shadowRoot?.querySelector('[data-jh="status"]')?.textContent ||
            ""
        ),
      null,
      { timeout: 15000 }
    );
    const state = await page.evaluate(() => ({
      asked: sent.map(q => `${q.label} [${q.type}: ${q.options.join("/")}]`),
      authorized: document.querySelector('[role="radio"][aria-checked="true"]')?.textContent,
      sponsorship: document.querySelector('button[aria-pressed="true"]')?.textContent
    }));
    assert.deepEqual(state, {
      asked: [
        "I am authorized to work in the US. [radio: Yes/No]",
        "Would you require sponsorship? [radio: Yes/No]"
      ],
      authorized: "Yes",
      sponsorship: "No"
    });
  } finally {
    await browser.close();
  }
});

// Ashby (Rescale, 2026-12-14): question titles are <label for=name>,
// Yes/No are aria-pressed buttons over a hidden checkbox, and the
// "Autofill from resume" box re-draws the form when given a file
test("Fill this page on an Ashby form", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const yesNo = name =>
      `<div class="ashby-application-form-input-yesno"><button aria-pressed="false" data-option="yes">Yes</button><button aria-pressed="false" data-option="no">No</button><input type="checkbox" tabindex="-1" name="${name}" style="opacity:0;position:absolute"></div>`;
    const fields = `
<div class="ashby-application-form-field-entry"><label class="ashby-application-form-question-title" for="_systemfield_name">Name</label><input id="_systemfield_name" name="_systemfield_name" required></div>
<div class="ashby-application-form-field-entry"><label class="ashby-application-form-question-title" for="_systemfield_resume">Resume</label>
  <div><input id="_systemfield_resume" type="file" style="display:none"><button>Upload File</button><p>or drag and drop here</p></div></div>
<div class="ashby-application-form-field-entry"><label class="_required ashby-application-form-question-title" for="q1">Do you now or in the future require Visa Sponsorship to work for Acme in the United States?</label>${yesNo("q1")}</div>
<div class="ashby-application-form-field-entry"><label class="_required ashby-application-form-question-title" for="q2">Are you a 2027 Spring Graduate who can commit 20 hours per week during your final semester?</label>${yesNo("q2")}</div>
<div class="ashby-application-form-field-entry"><label class="ashby-application-form-question-title" for="q3">Why is this role with Acme exciting to you?</label><textarea id="q3" name="q3"></textarea></div>`;
    const body = `<div class="ashby-application-form-autofill-input-root"><input id="auto" type="file" style="display:none"><h3>Autofill from resume</h3><p>Upload your resume here to autofill key application fields.</p></div>
<div id="fields">${fields}</div>
<script>
  const wire = () => { for (const el of document.querySelectorAll("button[aria-pressed]")) el.addEventListener("click", e => { e.preventDefault();
    for (const other of el.parentElement.querySelectorAll("button")) other.setAttribute("aria-pressed", String(other === el)); }); };
  wire();
  // Like Ashby: a file in the autofill box re-draws every field
  document.getElementById("auto").addEventListener("change", () => { document.getElementById("fields").innerHTML = ${JSON.stringify(fields)}; wire(); });
  window.sent = [];
  window.chrome = { runtime: { sendMessage: (m, cb) => setTimeout(() => cb(
    m.type === "pg-profile" ? ${JSON.stringify(PROFILE)} :
    m.type === "pg-resume" ? { base64: btoa("%PDF-1.4"), name: "resume.pdf" } :
    m.type === "pg-answers" ? (sent = m.questions, { answers: m.questions.map(q => ({ id: q.id,
      value: /Sponsorship/.test(q.label) ? "No" : /Graduate/.test(q.label) ? "Yes" : "I build AI agents." })), unanswered: [] }) : { ok: true }), 10) } };
</script>`;
    await page.route("https://jobs.ashbyhq.com/**", r => r.fulfill({ contentType: "text/html", body }));
    await page.goto("https://jobs.ashbyhq.com/acme/1/application");
    await page.addScriptTag({ content: common });
    await page.addScriptTag({ content: pageFill });
    await page.waitForFunction(
      () =>
        /filled/.test(
          document.getElementById("jh-host")?.shadowRoot?.querySelector('[data-jh="status"]')?.textContent ||
            ""
        ),
      null,
      { timeout: 15000 }
    );
    const state = await page.evaluate(() => ({
      asked: sent.map(q => `${q.label} [${q.type}: ${q.options.join("/")}]`),
      autofill: document.getElementById("auto").files.length,
      resume: document.getElementById("_systemfield_resume").files[0]?.name,
      pressed: [...document.querySelectorAll('button[aria-pressed="true"]')].map(b => b.textContent),
      why: document.getElementById("q3").value
    }));
    assert.deepEqual(state, {
      asked: [
        "Why is this role with Acme exciting to you? [textarea: ]",
        "Do you now or in the future require Visa Sponsorship to work for Acme in the United States? [radio: Yes/No]",
        "Are you a 2027 Spring Graduate who can commit 20 hours per week during your final semester? [radio: Yes/No]"
      ],
      autofill: 0,
      resume: "resume.pdf",
      pressed: ["No", "Yes"],
      why: "I build AI agents."
    });
  } finally {
    await browser.close();
  }
});

// What the user types into a question the app left empty is sent to
// the app when they press Submit (learned for next time)
test("Fill this page learns what the user typed", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const body = `<form><label for="fn">First Name *</label><input id="fn"><label for="ln">Last Name *</label><input id="ln"><label for="em">Email *</label><input id="em">
<label for="q">How many years of Python experience do you have? *</label><input id="q" required>
<button type="button" id="send">Submit application</button></form>
<script>
  window.learned = [];
  window.chrome = { runtime: { sendMessage: (m, cb) => setTimeout(() => cb(
    m.type === "pg-profile" ? ${JSON.stringify(PROFILE)} :
    m.type === "pg-answers" ? { answers: [], unanswered: [] } :
    m.type === "learn" ? (learned.push(...m.answers), { learned: 1 }) : { ok: true }), 10) } };
</script>`;
    await page.route("https://careers.acme.com/**", r => r.fulfill({ contentType: "text/html", body }));
    await page.goto("https://careers.acme.com/apply");
    await page.addScriptTag({ content: common });
    await page.addScriptTag({ content: pageFill });
    await page.waitForFunction(
      () =>
        /filled/.test(
          document.getElementById("jh-host")?.shadowRoot?.querySelector('[data-jh="status"]')?.textContent ||
            ""
        ),
      null,
      { timeout: 15000 }
    );
    await page.fill("#q", "3");
    await page.click("#send");
    await page.waitForFunction(() => window.learned.length > 0, null, { timeout: 5000 });
    assert.deepEqual(await page.evaluate(() => window.learned), [
      { label: "How many years of Python experience do you have?", type: "text", options: [], value: "3" }
    ]);
  } finally {
    await browser.close();
  }
});

// Sites with heavy CSS must not squash the panel (it lives in its own
// shadow root)
test("Fill this page panel ignores the site's CSS", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const hostile = `<style>div { line-height: 0 !important; height: 12px !important; overflow: hidden !important; font-size: 30px !important; }
button { position: absolute !important; top: 0 !important; }</style>${FORM}`;
    await page.route("https://careers.acme.com/**", r =>
      r.fulfill({ contentType: "text/html", body: hostile })
    );
    await page.goto("https://careers.acme.com/apply");
    await page.addScriptTag({ content: common });
    await page.addScriptTag({ content: pageFill });
    await page.waitForFunction(
      () =>
        /filled/.test(
          document.getElementById("jh-host")?.shadowRoot?.querySelector('[data-jh="status"]')?.textContent ||
            ""
        ),
      null,
      { timeout: 15000 }
    );
    const box = await page.locator('[data-jh="status"]').boundingBox();
    const fontSize = await page.locator('[data-jh="status"]').evaluate(el => getComputedStyle(el).fontSize);
    // Three lines of text, at the panel's own size
    assert.ok(box && box.height >= 45, `status height ${box?.height}`);
    assert.equal(fontSize, "13px");
    const buttons = await page
      .locator('[data-jh="done"], [data-jh="fill"]')
      .evaluateAll(els => els.map(e => getComputedStyle(e).position));
    assert.deepEqual(buttons, ["static", "static"]);
  } finally {
    await browser.close();
  }
});

// Greenhouse in the user's browser (greenhouse-fill.js): a company page
// showing Greenhouse's form in a frame (GitHub issue #1, Relay). The
// form imitates Greenhouse's: react-select dropdowns, checkbox groups,
// a resume input; the page's code takes over the form after a moment.
const greenhouseFill = await readFile(new URL("../../extension/greenhouse-fill.js", import.meta.url), "utf8");
const GH_FORM = `<p>We look forward to your application. Thank you for applying!</p>
<form id="application-form">
<label for="first_name">First Name*</label><input id="first_name" aria-required="true">
<label for="email">Email*</label><input id="email" aria-required="true">
<label for="resume">Resume*</label><input id="resume" type="file" aria-required="true">
<div class="select"><label for="gender">Gender</label><div class="select__control"><div class="select__value"></div><input id="gender" role="combobox" aria-expanded="false"></div></div>
<fieldset><legend>Salary expectations? Select all that apply.*</legend>
<input type="checkbox" id="question_7[]_1" name="question_7[]" required><label for="question_7[]_1">$40,000 - $49,999</label>
<input type="checkbox" id="question_7[]_2" name="question_7[]" required><label for="question_7[]_2">$70,000 - $79,999</label></fieldset>
<div class="field-wrapper"><label for="question_8">Can you work in Dallas?*</label><input id="question_8" aria-required="true"></div>
<button type="button" id="submit">Submit application</button>
</form>
<script>
 // "react-select": opens on mousedown or typing, an option click shows it as the value
 const input = document.getElementById("gender");
 const control = input.closest(".select__control");
 let live = false;
 const open = () => {
   if (!live || document.getElementById("menu")) return;
   const menu = document.createElement("div"); menu.id = "menu"; menu.setAttribute("role", "listbox");
   input.setAttribute("aria-controls", "menu"); input.setAttribute("aria-expanded", "true");
   for (const name of ["Female", "Male", "Decline to self-identify"]) {
     const o = document.createElement("div"); o.setAttribute("role", "option"); o.textContent = name;
     o.addEventListener("click", () => { control.querySelector(".select__value").innerHTML = '<div class="select__single-value">' + name + "</div>"; menu.remove(); });
     menu.append(o);
   }
   control.after(menu);
 };
 control.addEventListener("mousedown", open);
 input.addEventListener("input", open);
 // The page's code takes the form over a moment after it is drawn
 setTimeout(() => { live = true; document.getElementById("first_name").__reactFiber = {}; }, 300);
 document.getElementById("submit").addEventListener("click", () => { document.getElementById("application-form").remove(); document.body.insertAdjacentHTML("beforeend", "<h1>Thank you for applying.</h1>"); });
 window.reported = [];
 window.chrome = { runtime: { sendMessage: (m, cb) => { window.reported.push(m.type); setTimeout(() => cb?.(
   m.type === "gh-data" ? { id: 5, company: "Relay", coverLetter: null, fields: [
     { id: "first_name", type: "text", value: "J" }, { id: "email", type: "text", value: "j@x.com" },
     { id: "gender", type: "combobox", value: "Male" },
     { id: "question_7", type: "checkbox", label: "Salary", value: "$70,000 - $79,999" }] } :
   m.type === "pg-resume" ? { base64: btoa("%PDF-1.4"), name: "resume.pdf" } : { ok: true }), 10); } } };
</script>`;

test("Greenhouse form inside a company page is filled from what the app prepared", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route("https://relaypro.example/**", r =>
      r.fulfill({
        contentType: "text/html",
        body: `<h1>Careers</h1><iframe id="grnhse_iframe" src="https://job-boards.greenhouse.io/embed/job_app?for=relaypro&token=7968124" width="900" height="900"></iframe>`
      })
    );
    await page.route("https://job-boards.greenhouse.io/**", r =>
      r.fulfill({ contentType: "text/html", body: GH_FORM })
    );
    await page.goto("https://relaypro.example/careers/?gh_jid=7968124");
    const frame = page.frames().find(f => f.url().includes("greenhouse.io"));
    await frame.waitForSelector("#first_name");
    await frame.addScriptTag({ content: common });
    await frame.addScriptTag({ content: greenhouseFill });
    await frame.waitForFunction(() => /CS Basher filled/.test(document.body.innerText), null, {
      timeout: 20000
    });

    const state = await frame.evaluate(() => ({
      first: document.getElementById("first_name").value,
      email: document.getElementById("email").value,
      resume: document.getElementById("resume").files[0]?.name,
      gender: document.querySelector(".select__single-value")?.textContent,
      salary: [...document.querySelectorAll('input[name="question_7[]"]')]
        .filter(i => i.checked)
        .map(i => i.labels[0].textContent),
      dallasOutlined: document
        .getElementById("question_8")
        .closest(".field-wrapper")
        .style.outline.includes("solid"),
      banner: document.body.innerText.match(/CS Basher filled[^\n]*/)[0],
      // A description saying "Thank you for applying" is not a submission
      reportedBeforeSubmit: window.reported.includes("gh-submitted")
    }));
    assert.deepEqual(state, {
      first: "J",
      email: "j@x.com",
      resume: "resume.pdf",
      gender: "Male",
      salary: ["$70,000 - $79,999"],
      dallasOutlined: true,
      banner:
        "CS Basher filled 5 fields for Relay. 1 required field(s) outlined in red need you (click here to go to the next one), then click Submit application.",
      reportedBeforeSubmit: false
    });

    // A click on the bar goes to the red field still empty
    await frame.evaluate(() =>
      [...document.querySelectorAll("div")].find(d => /^CS Basher filled/.test(d.textContent)).click()
    );
    await frame.waitForFunction(() => document.activeElement?.id === "question_8", null, { timeout: 3000 });

    // The user's Submit: Greenhouse thanks them, the app is told
    await frame.click("#submit");
    await frame.waitForFunction(() => window.reported.includes("gh-submitted"), null, { timeout: 5000 });
  } finally {
    await browser.close();
  }
});

// Real misses from company sites: Yes/No questions read as the step
// heading ("3.Questions"), boxes read as their hint ("Please enter",
// "YYYY-MM"), a styled dropdown counted twice, "postcode"; AI drafts
// are outlined in yellow until the user changes them
test("Fill this page reads the real question and marks AI drafts", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const profile = { ...PROFILE, address: { zipCode: "60601" } };
    const body = `<form><label for="fn">First Name *</label><input id="fn"><label for="ln">Last Name *</label><input id="ln">
<h3>3.Questions</h3>
<div class="q"><div>Do you have a valid driver's license? *</div>
  <div><label><input type="radio" name="dl" value="y" required>Yes</label><label><input type="radio" name="dl" value="n">No</label></div></div>
<div class="q"><div>Graduation month</div><div><input id="grad" placeholder="YYYY-MM"></div></div>
<div class="q"><div>Referral code</div><div><input id="ref" placeholder="Please enter"></div></div>
<label for="start">How soon can you start? *</label>
<div class="w"><select id="start" style="display:none"><option value="">Select</option><option value="now">Immediately</option><option value="later">1-3 Months</option></select>
  <div><input id="start-search" aria-label="How soon can you start? *"></div></div>
<label for="pc">postcode</label><input id="pc">
<label for="zq">What is your current zip code? *</label><input id="zq">
</form>
<script>
  window.sent = [];
  window.chrome = { runtime: { sendMessage: (m, cb) => setTimeout(() => cb(
    m.type === "pg-profile" ? ${JSON.stringify(profile)} :
    m.type === "pg-answers" ? (sent = m.questions, { answers: [
      { id: "radio:dl", value: "Yes", source: "AI" }, { id: "start", value: "Immediately", source: "AI" }, { id: "grad", value: "2027-05", source: "Profile" }
    ], unanswered: [] }) : { ok: true }), 10) } };
</script>`;
    await page.route("https://careers.acme.com/**", r => r.fulfill({ contentType: "text/html", body }));
    await page.goto("https://careers.acme.com/apply");
    await page.addScriptTag({ content: common });
    await page.addScriptTag({ content: pageFill });
    await page.waitForFunction(
      () =>
        /filled/.test(
          document.getElementById("jh-host")?.shadowRoot?.querySelector('[data-jh="status"]')?.textContent ||
            ""
        ),
      null,
      { timeout: 15000 }
    );

    const state = await page.evaluate(
      `(${() => ({
        asked: sent.map(q => q.label).sort(),
        license: document.querySelector('input[name="dl"]:checked')?.value,
        start: document.getElementById("start").value,
        postcode: document.getElementById("pc").value,
        zipQuestion: document.getElementById("zq").value,
        status: document.getElementById("jh-host").shadowRoot.querySelector('[data-jh="status"]').textContent
      })})()`
    );
    assert.deepEqual(state.asked, [
      "Do you have a valid driver's license?",
      "Graduation month (YYYY-MM)",
      "How soon can you start?",
      "Referral code"
    ]);
    assert.equal(state.license, "y");
    assert.equal(state.start, "now");
    assert.equal(state.postcode, "60601");
    assert.equal(state.zipQuestion, "60601");
    assert.match(state.status, /2 in yellow: AI drafts/);

    // Yellow on the two AI drafts, not on the answer from the profile
    const yellow = "rgb(234, 179, 8) solid 2px";
    const outlines = () =>
      page.evaluate(
        `[${[".w", 'div:has(> label > input[name="dl"])', "#grad"].map(s => `document.querySelector(${JSON.stringify(s)}).style.outline`)}]`
      );
    assert.deepEqual(await outlines(), [yellow, yellow, ""]);

    // Changed by the user: no longer a draft
    await page.evaluate(
      `(${() => {
        const s = document.getElementById("start");
        s.value = "later";
        s.dispatchEvent(new Event("change", { bubbles: true }));
      }})()`
    );
    await page.waitForFunction(`document.querySelector(".w").style.outline === ""`, null, { timeout: 5000 });
  } finally {
    await browser.close();
  }
});

// A cover letter field is filled with the letter the app wrote (the PDF
// for an upload, the text for a text box), never asked as a question,
// and outlined yellow
test("Fill this page fills cover letters and marks them yellow", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const body = `<form><label for="fn">First Name *</label><input id="fn"><label for="ln">Last Name *</label><input id="ln">
<label for="cv">Resume *</label><input id="cv" type="file">
<label for="cl">Cover Letter</label><input id="cl" type="file">
<label for="clt">Cover letter (paste here)</label><textarea id="clt"></textarea>
<label for="why">Why do you want to work here?</label><textarea id="why"></textarea>
</form>
<script>
  window.sent = []; window.letters = 0;
  window.chrome = { runtime: { sendMessage: (m, cb) => setTimeout(() => cb(
    m.type === "pg-profile" ? ${JSON.stringify(PROFILE)} :
    m.type === "pg-resume" ? { base64: btoa("%PDF-1.4"), name: "resume.pdf" } :
    m.type === "pg-cover" ? (letters++, { base64: btoa("%PDF-1.4 letter"), name: "J_D_Cover_Letter.pdf", text: "Dear Acme Hiring Team,\\n\\nI build things." }) :
    m.type === "pg-answers" ? (sent = m.questions, { answers: [], unanswered: [] }) : { ok: true }), 10) } };
</script>`;
    await page.route("https://careers.acme.com/**", r => r.fulfill({ contentType: "text/html", body }));
    await page.goto("https://careers.acme.com/apply");
    await page.addScriptTag({ content: common });
    await page.addScriptTag({ content: pageFill });
    await page.waitForFunction(
      () =>
        /filled/.test(
          document.getElementById("jh-host")?.shadowRoot?.querySelector('[data-jh="status"]')?.textContent ||
            ""
        ),
      null,
      { timeout: 15000 }
    );

    const state = await page.evaluate(
      `(${() => ({
        asked: sent.map(q => q.label),
        letters,
        resume: document.getElementById("cv").files[0]?.name,
        upload: document.getElementById("cl").files[0]?.name,
        text: document.getElementById("clt").value,
        outlines: ["cl", "clt", "why"].map(id => document.getElementById(id).style.outline)
      })})()`
    );
    assert.equal(state.resume, "resume.pdf");
    assert.equal(state.upload, "J_D_Cover_Letter.pdf");
    assert.match(state.text, /^Dear Acme Hiring Team,/);
    assert.equal(state.letters, 1, "the letter is asked for once per fill");
    assert.deepEqual(
      state.asked,
      ["Why do you want to work here?"],
      "a cover letter is not sent as a question"
    );
    const yellow = "rgb(234, 179, 8) solid 2px";
    assert.deepEqual(state.outlines.slice(0, 2), [yellow, yellow]);
  } finally {
    await browser.close();
  }
});

// Workable: city / postcode / country are merged into "Address" and
// emptied. Into an empty address that is the full address; into the
// site's own guess (a location from the connection) it is undone.
for (const guess of ["", "Waukegan, United States of America"]) {
  test(`Fill this page with merged address boxes (${guess ? "site's guess" : "empty"})`, async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const profile = {
        ...PROFILE,
        address: { street: "1 Main St", city: "Chicago", zipCode: "60601", country: "United States" }
      };
      const body = `<form><label for="fn">First Name *</label><input id="fn"><label for="ln">Last Name *</label><input id="ln">
<label for="address">Address *</label><input id="address" name="address" required value="${guess}">
<input id="city" name="city" placeholder=""><label for="city">city</label>
<label for="postcode">postcode</label><input id="postcode" name="postcode"><label for="country">country</label><input id="country" name="country">
</form>
<script>
  for (const id of ["city", "postcode", "country"]) document.getElementById(id).addEventListener("input", e => setTimeout(() => {
    const a = document.getElementById("address"); a.value = [a.value, e.target.value].filter(Boolean).join(", "); e.target.value = ""; }, 100));
  window.chrome = { runtime: { sendMessage: (m, cb) => setTimeout(() => cb(
    m.type === "pg-profile" ? ${JSON.stringify(profile)} : m.type === "pg-answers" ? { answers: [], unanswered: [] } : { ok: true }), 10) } };
</script>`;
      await page.route("https://apply.acme.com/**", r => r.fulfill({ contentType: "text/html", body }));
      await page.goto("https://apply.acme.com/j/1/apply");
      await page.addScriptTag({ content: common });
      await page.addScriptTag({ content: pageFill });
      const done = `/filled/.test(document.getElementById("jh-host")?.shadowRoot?.querySelector('[data-jh="status"]')?.textContent || "")`;
      await page.waitForFunction(done, null, { timeout: 15000 });
      const expected = guess || "1 Main St, Chicago, 60601, United States";
      assert.equal(await page.inputValue("#address"), expected);
      assert.equal(
        await page.evaluate(
          `document.getElementById("jh-host").shadowRoot.querySelector('[data-jh="missing"]').textContent`
        ),
        ""
      );
      assert.equal(
        await page.evaluate(`document.getElementById("address").style.outline`),
        guess ? "rgb(234, 179, 8) solid 2px" : ""
      );

      // Fill again adds nothing
      await page.evaluate(
        `document.getElementById("jh-host").shadowRoot.querySelector('[data-jh="fill"]').click()`
      );
      await page.waitForTimeout(2500);
      assert.equal(await page.inputValue("#address"), expected);
    } finally {
      await browser.close();
    }
  });
}

test("Bombardier-style resume dialog, empty education and grouped radio labels", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const body = `<form>
      <button type="button" aria-haspopup="dialog" onclick="document.querySelector('dialog').show()">Upload a Resume</button>
      <label>Cover Letter<input type="file" id="cover"></label>
      <section><h3>Education Information</h3>There are no items in this section.
        <button type="button" onclick="this.outerHTML='&lt;label&gt;University&lt;input id=uni&gt;&lt;/label&gt;'">Add</button>
      </section>
      <label>Other Phone<input id="other"></label>
      <span id="yes">Yes</span><span id="no">No</span>
      ${[
        "Are you over the age of eighteen (18)?",
        "Will you now, or in the future, require visa sponsorship to maintain legal employment status at Bombardier in the United States?",
        "Are you currently enrolled in courses and attending a four-year university?",
        "Are you eligible to obtain ITAR clearance?"
      ]
        .map(
          (label, i) =>
            `<span id="q${i}">${label}</span><div role="radiogroup" aria-required="true">
        <input type="radio" aria-labelledby="q${i} yes"><input type="radio" aria-labelledby="q${i} no"></div>`
        )
        .join("")}
      </form>
      <dialog aria-label="Upload a Resume"><input type="file"></dialog>
      <script>
      window.sent = [];
      window.chrome = {runtime:{sendMessage:(m,cb)=>cb(
        m.type === "pg-profile" ? ${JSON.stringify(PROFILE)} :
        m.type === "pg-resume" ? {base64:btoa("%PDF"),name:"resume.pdf"} :
        m.type === "pg-answers" ? (sent=m.questions,{answers:sent.slice(0,3).map((q,i)=>({id:q.id,value:i===1?"No":"Yes"}))}) : {})}};
      </script>`;
    await page.setContent(body);
    await page.addScriptTag({ content: common });
    await page.addScriptTag({ content: pageFill });
    await page.waitForFunction(
      () =>
        /filled/.test(
          document.getElementById("jh-host")?.shadowRoot?.querySelector('[data-jh="status"]')?.textContent ||
            ""
        ),
      null,
      { timeout: 10000 }
    );
    assert.equal(await page.locator("#uni").count(), 1, await page.locator("section").innerHTML());
    assert.equal(await page.locator("#uni").inputValue(), PROFILE.education.university);
    assert.equal(await page.locator("#other").inputValue(), "");
    assert.equal(await page.locator("#cover").inputValue(), "");
    assert.match(await page.locator("dialog input").inputValue(), /resume.pdf$/);
    assert.deepEqual(
      await page.evaluate(() => sent.filter(q => q.type === "radio").map(q => [q.required, ...q.options])),
      Array(4).fill([true, "Yes", "No"])
    );
    assert.deepEqual(
      await page.locator(":checked").evaluateAll(els => els.map(el => el.getAttribute("aria-labelledby"))),
      ["q0 yes", "q1 no", "q2 yes"]
    );
  } finally {
    await browser.close();
  }
});

// Forms built from web components (SmartRecruiters and others): the
// fields live inside open shadow roots, where the filler used to find
// nothing at all, not even the resume box
test("Fill this page finds fields inside web components", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const body = `<form id="f"></form>
<script>
  // <x-field label="..." type="..."> with its own label and input inside
  customElements.define("x-field", class extends HTMLElement {
    connectedCallback() {
      const root = this.attachShadow({ mode: "open" });
      const t = this.getAttribute("type") || "text";
      root.innerHTML = t === "radio"
        ? '<div id="q">' + this.getAttribute("label") + '</div><div role="radiogroup" aria-labelledby="q"><label><input type="radio" name="r" value="y">Yes</label><label><input type="radio" name="r" value="n">No</label></div>'
        : '<label for="i">' + this.getAttribute("label") + '</label><input id="i" type="' + t + '"' + (this.hasAttribute("required") ? " required" : "") + '>';
    }
  });
  for (const [label, type, req] of [["First name", "text", 1], ["Last name", "text", 1], ["Email", "email", 1], ["Resume", "file", 1], ["Are you willing to relocate?", "radio", 0]]) {
    const el = document.createElement("x-field"); el.setAttribute("label", label); el.setAttribute("type", type); if (req) el.setAttribute("required", "");
    document.getElementById("f").append(el);
  }
  window.sent = [];
  window.chrome = { runtime: { sendMessage: (m, cb) => setTimeout(() => cb(
    m.type === "pg-profile" ? ${JSON.stringify(PROFILE)} :
    m.type === "pg-resume" ? { base64: btoa("%PDF-1.4"), name: "resume.pdf" } :
    m.type === "pg-answers" ? (sent = m.questions, { answers: [{ id: m.questions[0]?.id, value: "Yes", source: "AI" }], unanswered: [] }) : { ok: true }), 10) } };
</script>`;
    await page.route("https://jobs.acme.com/**", r => r.fulfill({ contentType: "text/html", body }));
    await page.goto("https://jobs.acme.com/apply/1");
    await page.addScriptTag({ content: common });
    await page.addScriptTag({ content: pageFill });
    await page.waitForFunction(
      `/filled/.test(document.getElementById("jh-host")?.shadowRoot?.querySelector('[data-jh="status"]')?.textContent || "")`,
      null,
      { timeout: 15000 }
    );
    const state = await page.evaluate(`(() => {
      const f = [...document.querySelectorAll("x-field")].map(x => x.shadowRoot);
      return { first: f[0].querySelector("input").value, last: f[1].querySelector("input").value, email: f[2].querySelector("input").value,
        resume: f[3].querySelector("input").files[0]?.name, relocate: f[4].querySelector("input:checked")?.value, asked: sent.map(q => q.label) };
    })()`);
    assert.deepEqual(state, {
      first: "J",
      last: "D",
      email: "j@x.com",
      resume: "resume.pdf",
      relocate: "y",
      asked: ["Are you willing to relocate?"]
    });
  } finally {
    await browser.close();
  }
});

// SAP SuccessFactors (NetJets): dropdowns are <div role="combobox"> that
// open on a click but take an option only on a whole mouse press, each
// with a hidden text box beside it; the resume and education sections
// open from buttons; Desired Salary wants a plain number
test("Fill this page on a SAP SuccessFactors form", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const sapSelect = (id, label, items) => `<label id="${id}-l" for="${id}-hiddenInput">${label}</label>
      <div id="${id}" class="slt" data-items="${items.join("|")}"><div id="${id}-hiddenSelect" role="combobox" aria-haspopup="listbox" aria-required="true" aria-labelledby="${id}-l" tabindex="0"><span>No Selection</span></div>
      <input id="${id}-hiddenInput" aria-hidden="true" tabindex="-1" style="width:8px"></div>`;
    const body = `<form>
      <button type="button">Upload a Resume<span style="position:absolute;clip:rect(0 0 0 0)">Upload a Resume Opens a dialog</span></button>
      ${sapSelect("st", "State / Province", ["No Selection", "Indiana", "Illinois"])}
      <label>Address Line 2<input id="a2"></label>
      <label>Phone Country Code<input id="cc"></label>
      ${sapSelect("hear", "How did you hear about this position?", ["No Selection", "Handshake", "LinkedIn"])}
      ${sapSelect("auth", "Are you legally authorized to work in the country of the job for which you are applying?", ["No Selection", "Yes", "No"])}
      <label>Desired Salary<input id="pay" onchange="this.setAttribute('aria-invalid', String(!/^[0-9.]+$/.test(this.value)))"></label>
      <div><div>Formal Education</div><div>There are no items in this section.</div><span>Formal Education section with 0 rows</span>
        <button type="button" onclick="this.outerHTML='&lt;label&gt;University&lt;input id=uni&gt;&lt;/label&gt;'"> Add</button></div>
    </form>
    <div id="resumeDialog" role="dialog" aria-label="Upload a Resume" hidden><input type="file"></div>
    <script>
      document.querySelector("form > button").onclick = () => document.getElementById("resumeDialog").hidden = false;
      // A list opens on click; an option is taken only on mouseup (SAP's "tap")
      for (const box of document.querySelectorAll(".slt")) box.addEventListener("click", () => {
        document.querySelector("[role=listbox]")?.remove();
        const list = document.createElement("ul"); list.setAttribute("role", "listbox");
        for (const item of box.dataset.items.split("|")) {
          const li = document.createElement("li"); li.setAttribute("role", "option"); li.textContent = item;
          li.addEventListener("mouseup", () => { box.querySelector("span").textContent = item; list.remove(); });
          list.append(li);
        }
        document.body.append(list);
      });
      window.sent = [];
      window.chrome = { runtime: { sendMessage: (m, cb) => setTimeout(() => cb(
        m.type === "pg-profile" ? ${JSON.stringify({ ...PROFILE, address: { country: "United States", state: "Illinois" } })} :
        m.type === "pg-resume" ? { base64: btoa("%PDF-1.4"), name: "resume.pdf" } :
        m.type === "pg-answers" ? (sent = m.questions, { answers: m.questions.map(q => ({ id: q.id, value:
          /hear/.test(q.label) ? "LinkedIn" : /authorized/.test(q.label) ? "Yes" : /Salary/.test(q.label) ? "$30/hour" : "" })), unanswered: [] }) : { ok: true }), 10) } };
    </script>`;
    await page.route("https://career4.successfactors.com/**", r =>
      r.fulfill({ contentType: "text/html", body })
    );
    await page.goto("https://career4.successfactors.com/portalcareer?_s.crb=abc");
    await page.addScriptTag({ content: common });
    await page.addScriptTag({ content: pageFill });
    await page.waitForFunction(
      `/filled/.test(document.getElementById("jh-host")?.shadowRoot?.querySelector('[data-jh="status"]')?.textContent || "")`,
      null,
      { timeout: 20000 }
    );
    const state = await page.evaluate(`(() => ({
      state: document.querySelector("#st span").textContent, hear: document.querySelector("#hear span").textContent,
      auth: document.querySelector("#auth span").textContent, a2: a2.value, cc: cc.value, pay: pay.value,
      uni: document.getElementById("uni")?.value ?? null, resume: document.querySelector("#resumeDialog input").files[0]?.name,
      hiddenBoxes: [...document.querySelectorAll("[aria-hidden=true]")].map(i => i.value).join(""),
      asked: sent.map(q => q.label + ":" + (q.options || []).join("/"))
    }))()`);
    assert.deepEqual(state, {
      state: "Illinois",
      hear: "LinkedIn",
      auth: "Yes",
      a2: "",
      cc: "+1",
      pay: "30",
      uni: PROFILE.education.university,
      resume: "resume.pdf",
      hiddenBoxes: "",
      asked: [
        "How did you hear about this position?:Handshake/LinkedIn",
        "Are you legally authorized to work in the country of the job for which you are applying?:Yes/No",
        "Desired Salary:"
      ]
    });
  } finally {
    await browser.close();
  }
});

// SuccessFactors (Corning): the form is split into closed sections (or has
// "Expand all sections"), and the resume "+" icon is named only by
// aria-labelledby and opens an unnamed dialog
test("SuccessFactors: closed sections are opened and the resume + is found", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const section = (
      title,
      inner,
      open
    ) => `<div class="sec"><h2><button type="button" aria-expanded="${open}" onclick="this.setAttribute('aria-expanded','true');this.closest('.sec').querySelector('.body').hidden=false">${title}</button></h2>
      <div class="body"${open ? "" : " hidden"}>${inner}</div></div>`;
    const docs = `<label id="l38">* Resume/CV</label><span id="act" style="position:absolute;clip:rect(0 0 0 0)">Upload a Resume Opens a dialog</span>
      <span role="button" tabindex="0" aria-labelledby="l38 act" style="display:inline-block;width:16px;height:16px" onclick="dlg.hidden=false"></span>`;
    const pageWith = top => `${top}<form>
      ${section("My Documents", docs, true)}
      ${section("Profile Information", '<label>First Name<input id="fn"></label><label>Last Name<input id="ln"></label>', false)}
      ${section("Contact", '<label>Email<input id="em"></label>', false)}
    </form>
    <div role="dialog" id="dlg" hidden><h3>Attach</h3><input type="file"></div>
    <script>
      window.chrome = { runtime: { sendMessage: (m, cb) => setTimeout(() => cb(
        m.type === "pg-profile" ? ${JSON.stringify(PROFILE)} :
        m.type === "pg-resume" ? { base64: btoa("%PDF-1.4"), name: "resume.pdf" } :
        m.type === "pg-answers" ? { answers: [], unanswered: [] } : { ok: true }), 10) } };
    </script>`;
    const expandAll = `<a role="button" tabindex="0" onclick="document.querySelectorAll('.sec').forEach(s=>{s.querySelector('button').setAttribute('aria-expanded','true');s.querySelector('.body').hidden=false})">Expand all sections</a>`;
    const results = [];
    for (const top of ["", expandAll]) {
      await page.route("https://career4.successfactors.com/**", r =>
        r.fulfill({ contentType: "text/html", body: pageWith(top) })
      );
      await page.goto("https://career4.successfactors.com/portalcareer?_s.crb=abc");
      await page.addScriptTag({ content: common });
      await page.addScriptTag({ content: pageFill });
      await page.waitForFunction(
        `/filled/.test(document.getElementById("jh-host")?.shadowRoot?.querySelector('[data-jh="status"]')?.textContent || "")`,
        null,
        { timeout: 20000 }
      );
      results.push(
        await page.evaluate(
          `[fn.value, ln.value, em.value, document.querySelector("#dlg input").files[0]?.name || ""]`
        )
      );
      await page.unroute("https://career4.successfactors.com/**");
    }
    assert.deepEqual(results, [
      ["J", "D", "j@x.com", "resume.pdf"],
      ["J", "D", "j@x.com", "resume.pdf"]
    ]);
  } finally {
    await browser.close();
  }
});

// "I submitted this" records the company and title read from the page:
// the page's JobPosting data, Handshake's job page, else its title
test("the job's company and title are read from its page", async () => {
  const jobInfo = await readFile(new URL("../../extension/job-info.js", import.meta.url), "utf8");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const read = async (url, body) => {
      await page.route(url, r => r.fulfill({ contentType: "text/html", body }));
      await page.goto(url);
      await page.addScriptTag({ content: jobInfo });
      return page.evaluate("window.__jobInfo()");
    };
    assert.deepEqual(
      await read(
        "https://careers.acme.com/job/1",
        `<title>Careers</title>
      <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},{"@type":"JobPosting","title":"Software Engineer Intern",
      "hiringOrganization":{"@type":"Organization","name":"Acme Robotics"},"jobLocation":[{"@type":"Place","address":{"addressLocality":"Chicago","addressRegion":"IL"}}]}]}</script>`
      ),
      { company: "Acme Robotics", title: "Software Engineer Intern", location: "Chicago, IL" }
    );
    assert.deepEqual(
      await read(
        "https://app.joinhandshake.com/stu/jobs/123",
        `<h1>Data Analyst Intern</h1><a href="/e/555">Initech</a>`
      ),
      { company: "Initech", title: "Data Analyst Intern", location: "" }
    );
    assert.deepEqual(
      await read(
        "https://www.linkedin.com/jobs/view/4100000001/",
        `<title>Software Engineer Intern | Acme | LinkedIn</title>
      <main><div class="job-details-jobs-unified-top-card__job-title"><h1>Software Engineer Intern</h1></div>
      <div class="job-details-jobs-unified-top-card__company-name"><a href="/company/acme/">Acme Robotics</a></div></main>`
      ),
      { company: "Acme Robotics", title: "Software Engineer Intern", location: "" }
    );
    assert.deepEqual(
      await read("https://jobs.globex.com/posting/7", `<title>Backend Engineer | Globex</title>`),
      { company: "Globex", title: "Backend Engineer", location: "" }
    );
  } finally {
    await browser.close();
  }
});

// Handshake and LinkedIn: after the user's Apply, the site's "submitted /
// sent" message records the job (once), with the job as it was before the
// page changed
test("Handshake's and LinkedIn's submitted messages record the job", async () => {
  const jobInfo = await readFile(new URL("../../extension/job-info.js", import.meta.url), "utf8");
  const handshake = await readFile(new URL("../../extension/applied-watch.js", import.meta.url), "utf8");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route("https://app.joinhandshake.com/**", r =>
      r.fulfill({
        contentType: "text/html",
        body: `
      <h1>Data Analyst Intern</h1><a href="/e/555">Initech</a>
      <p>You may have applied to similar jobs.</p>
      <button onclick="setTimeout(() => { document.body.innerHTML = '<div role=alert>Your application was submitted!</div>'; setTimeout(() => document.body.append(Object.assign(document.createElement('p'), { textContent: 'Application submitted' })), 50) }, 50)">Submit Application</button>
      <script>window.sent = []; window.chrome = { runtime: { sendMessage: m => sent.push(m) } };</script>`
      })
    );
    await page.goto("https://app.joinhandshake.com/stu/jobs/123");
    await page.addScriptTag({ content: jobInfo });
    await page.addScriptTag({ content: handshake });
    // Text on the page before any Apply is not a confirmation
    await page.evaluate(
      `document.body.append(Object.assign(document.createElement("p"), { textContent: "Application submitted" }))`
    );
    await page.waitForTimeout(100);
    assert.deepEqual(await page.evaluate("sent"), []);
    await page.click("button");
    await page.waitForTimeout(400);
    assert.deepEqual(await page.evaluate("sent"), [
      { type: "site-applied", info: { company: "Initech", title: "Data Analyst Intern", location: "" } }
    ]);

    // LinkedIn Easy Apply beside a job list: the job's top card, then
    // "Your application was sent to <company>"; without a company on the
    // card, the message names it
    for (const [card, job] of [
      [`<a href="/company/acme">Acme Robotics</a>`, 1],
      ["", 2]
    ]) {
      await page.route("https://www.linkedin.com/**", r =>
        r.fulfill({
          contentType: "text/html",
          body: `
        <main><div class="jobs-search__job-details"><h1>Software Engineer Intern</h1>${card}</div>
        <button aria-label="Submit application" onclick="setTimeout(() => document.body.append(Object.assign(document.createElement('h2'), { textContent: 'Your application was sent to Acme Robotics!' })), 50)"><span>Submit application</span></button></main>
        <script>window.sent = []; window.chrome = { runtime: { sendMessage: m => sent.push(m) } };</script>`
        })
      );
      // Another job from the same list, in the same tab
      await page.goto(`https://www.linkedin.com/jobs/search/?currentJobId=410000000${job}`);
      await page.addScriptTag({ content: jobInfo });
      await page.addScriptTag({ content: handshake });
      await page.click("button span");
      await page.waitForTimeout(300);
      assert.deepEqual(await page.evaluate("sent"), [
        {
          type: "site-applied",
          info: { company: "Acme Robotics", title: "Software Engineer Intern", location: "" }
        }
      ]);
      await page.unroute("https://www.linkedin.com/**");
    }
  } finally {
    await browser.close();
  }
});

// Workday (workday-fill.js): "How did you hear" is a popup picker whose
// list opens at the end of the page. Another field's list left open
// (Country) must never be read as its options (myhrabc, Dec 2026). The
// first Work Experience block is filled from the profile's latest job.
const workdayFill = await readFile(new URL("../../extension/workday-fill.js", import.meta.url), "utf8");
const WD_PAGE = `<h2 data-automation-id="pageHeaderTitleText">My Experience</h2>
<ul role="listbox" id="stale"><li role="option">Afghanistan</li><li role="option">Albania</li></ul>
<div data-automation-id="formField-source"><label>How Did You Hear About Us?*</label>
 <div data-automation-id="multiselectInputContainer"><input id="src"></div></div>
<h3>Work Experience 1</h3>
<div data-automation-id="formField-jobTitle"><label>Job Title*</label><input id="jt"></div>
<div data-automation-id="formField-companyName"><label>Company*</label><input id="co"></div>
<div data-automation-id="formField-currentlyWorkHere"><label>I currently work here</label><input type="checkbox" id="cur"></div>
<div data-automation-id="formField-startDate"><label>From*</label><input data-automation-id="dateSectionMonth-input" id="fm"><input data-automation-id="dateSectionYear-input" id="fy"></div>
<div data-automation-id="formField-endDate"><label>To*</label><input data-automation-id="dateSectionMonth-input" id="tm"><input data-automation-id="dateSectionYear-input" id="ty"></div>
<h3>Work Experience 2</h3>
<div data-automation-id="formField-jobTitle2"><label>Job Title</label><input id="jt2"></div>
<script>
 // The picker's list loads a moment after the click, at the end of the
 // page, outside the field. Clicking a stale country is recorded.
 const field = document.querySelector('[data-automation-id="formField-source"]');
 window.wrongClick = "";
 for (const o of document.querySelectorAll("#stale li")) o.addEventListener("click", () => window.wrongClick = o.textContent);
 document.getElementById("src").addEventListener("click", () => setTimeout(() => {
   if (document.getElementById("pop")) return;
   const pop = document.createElement("div"); pop.id = "pop";
   for (const name of ["Job Board", "LinkedIn", "Referral"]) {
     const o = document.createElement("div"); o.setAttribute("data-automation-id", "promptOption"); o.textContent = name;
     o.addEventListener("click", () => {
       field.querySelector('[data-automation-id="multiselectInputContainer"]').insertAdjacentHTML("beforeend", '<div data-automation-id="selectedItem">' + name + "</div>");
       pop.remove();
     });
     pop.append(o);
   }
   document.body.append(pop);
 }, 400));
 // Auto Next off, so the test stays on this step
 window.chrome = { storage: { local: { get: async () => ({ workdayAutoNext: false, workdayAutoSubmit: false }), set: async () => {} } },
  runtime: { sendMessage: (m, cb) => setTimeout(() => cb?.(
   m.type === "wd-managed" ? { managed: false } :
   m.type === "wd-profile" ? { firstName: "J", lastName: "D", email: "j@x.com", phone: "3125550100", address: {}, linkedin: "", heardAbout: "LinkedIn",
     education: {}, eeo: {},
     employment: { company: "Initech", title: "Software Intern", startMonth: "June", startYear: "2025", endMonth: "August", endYear: "2025", current: false } } :
   m.type === "wd-resume" ? { error: "none" } :
   m.type === "wd-answers" ? { answers: [], unanswered: [] } : { ok: true }), 10) } };
</script>`;

test("Workday: How did you hear ignores another open list; work experience is filled", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route("https://acme.wd5.myworkdayjobs.com/**", r =>
      r.fulfill({ contentType: "text/html", body: WD_PAGE })
    );
    await page.goto("https://acme.wd5.myworkdayjobs.com/en-US/careers/job/apply");
    await page.addScriptTag({ content: common });
    await page.addScriptTag({ content: workdayFill });
    await page.waitForFunction(
      () =>
        document.querySelector('[data-automation-id="selectedItem"]') && document.getElementById("ty").value,
      null,
      { timeout: 20000 }
    );
    const state = await page.evaluate(() => ({
      heard: document.querySelector('[data-automation-id="selectedItem"]').textContent,
      title: document.getElementById("jt").value,
      company: document.getElementById("co").value,
      current: document.getElementById("cur").checked,
      from: document.getElementById("fm").value + "/" + document.getElementById("fy").value,
      to: document.getElementById("tm").value + "/" + document.getElementById("ty").value,
      second: document.getElementById("jt2").value,
      wrongClick: window.wrongClick
    }));
    assert.deepEqual(state, {
      heard: "LinkedIn",
      title: "Software Intern",
      company: "Initech",
      current: false,
      from: "06/2025",
      to: "08/2025",
      second: "",
      wrongClick: ""
    });
  } finally {
    await browser.close();
  }
});

// Georgia's Workday (Dec 2026): a choice at the top of My Information
// redraws the name and phone boxes, which were then left empty
test("Workday: fields redrawn after a choice are filled", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const names =
      '<div data-automation-id="formField-legalNameSection_firstName"><label>First Name*</label><input></div>' +
      '<div data-automation-id="formField-legalNameSection_lastName"><label>Last Name*</label><input></div>' +
      '<div data-automation-id="formField-phoneNumber"><label>Phone Number*</label><input></div>';
    const body = WD_PAGE.replace(
      '<h2 data-automation-id="pageHeaderTitleText">My Experience</h2>',
      '<h2 data-automation-id="pageHeaderTitleText">My Information</h2>'
    )
      .replace("<h3>Work Experience 1</h3>", `<div id="names">${names}</div><h3>Work Experience 1</h3>`)
      .replace(
        "pop.remove();\n     });",
        `pop.remove();
       document.getElementById("names").innerHTML = ${JSON.stringify(names)};
     });`
      );
    assert.ok(body.includes('getElementById("names").innerHTML'), "the page redraws the names");
    await page.route("https://acme.wd5.myworkdayjobs.com/**", r =>
      r.fulfill({ contentType: "text/html", body })
    );
    await page.goto("https://acme.wd5.myworkdayjobs.com/en-US/careers/job/apply");
    await page.addScriptTag({ content: common });
    await page.addScriptTag({ content: workdayFill });
    await page.waitForFunction(() => document.getElementById("ty").value, null, { timeout: 20000 });
    const values = await page.evaluate(() =>
      [...document.querySelectorAll("#names input")].map(i => i.value)
    );
    assert.deepEqual(values, ["J", "D", "3125550100"]);
  } finally {
    await browser.close();
  }
});

// "Fill this page" runs in every frame (Tesla, Dec 2026: "No fields
// found: 2 frame(s)"). The form in an iCIMS-style frame is filled; the
// ad frame and the page around it show no box.
test("Fill this page fills a form inside a frame from another site", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const fake = `<script>window.chrome = { runtime: { sendMessage: (m, cb) => setTimeout(() => cb?.({ ok: true }), 10) } };</script>`;
    await page.route("https://careers.acme.com/**", r =>
      r.fulfill({
        contentType: "text/html",
        body: `<h1>Software Intern</h1><iframe src="https://ads.example.net/ad" width="300" height="100"></iframe>
       <iframe src="https://acme.icims.com/jobs/1/apply" width="900" height="1400"></iframe>${fake}`
      })
    );
    await page.route("https://ads.example.net/**", r =>
      r.fulfill({ contentType: "text/html", body: `<a href="#">Ad</a><input type="hidden">${fake}` })
    );
    await page.route("https://acme.icims.com/**", r => r.fulfill({ contentType: "text/html", body: FORM }));
    await page.goto("https://careers.acme.com/apply");
    await page.waitForLoadState("load");
    // As chrome.scripting with allFrames: true
    for (const frame of page.frames()) {
      await frame.addScriptTag({ content: common });
      await frame.addScriptTag({ content: pageFill });
    }
    const form = page.frames().find(f => f.url().includes("icims"));
    await form.waitForFunction(
      () =>
        /filled/.test(
          document.getElementById("jh-host")?.shadowRoot?.querySelector('[data-jh="status"]')?.textContent ||
            ""
        ),
      null,
      { timeout: 15000 }
    );
    assert.equal(await form.evaluate(() => document.getElementById("fn").value), "J");
    await page.waitForTimeout(4500);
    const box = f =>
      f.evaluate(() =>
        Boolean(document.getElementById("jh-host")?.shadowRoot?.querySelector('[data-jh="status"]'))
      );
    assert.equal(await box(page.mainFrame()), false, "the page around the frame shows no box");
    assert.equal(
      await box(page.frames().find(f => f.url().includes("ads"))),
      false,
      "the ad frame shows no box"
    );
  } finally {
    await browser.close();
  }
});

// Type-to-search dropdowns (Oracle: cleared on leaving when nothing was
// chosen; react-select: the choice sits beside an empty box), month and
// year asked apart, and names only the field's hints give away
test("Fill this page chooses in searchable dropdowns and reads the field's own hints", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const search = (id, label, items, extra = "") =>
      `<label for="${id}">${label} *</label><div><input id="${id}" role="combobox" aria-required="true" class="search" data-items="${items}" ${extra}></div>`;
    const profile = {
      ...PROFILE,
      education: {
        ...PROFILE.education,
        university: "University of Illinois Chicago",
        degree: "Bachelor of Science"
      },
      address: {
        street: "1 Main St",
        city: "Deerfield",
        state: "IL",
        zipCode: "60015",
        country: "United States"
      }
    };
    const body = `<form>
<label for="a1">Legal given</label><input id="a1" autocomplete="given-name">
<label for="a2">Family</label><input id="a2" name="candidate[last_name]">
<label for="a3">Home State</label><select id="a3"><option value="">Select</option><option>Indiana</option><option>Illinois</option></select>
<label for="n1">Country of Citizenship</label><input id="n1"><label for="n2">Reference email</label><input id="n2">
<label for="n3">Postal Code Extension</label><input id="n3"><label for="n4">Other contact</label><input id="n4" name="emergency_phone">
${search("city", "City", "Deerfield|Deer Park|Chicago", 'data-after="state" data-slow="400"')}
${search("state", "State", "Idaho|Illinois|Indiana")}
${search("school", "School", "University of Illinois|University of Illinois Springfield|University of Illinois - Chicago|University of Chicago", 'data-typed="1" data-phrase="1" data-slow="400"')}
${search("smonth", "Start Date Month", "July|August|September")}${search("syear", "Start Date Year", "2022|2023|2024")}
<label for="emp">Employer Name</label><input id="emp"><label for="jt">Job Title</label><input id="jt">
${search("wmonth", "Start Date Month", "May|June|July")}
<label for="emp2">Employer Name</label><input id="emp2">
${search("vet", "Veteran status", "I am a protected veteran|I am a veteran")}
${search("shift", "Which shift suits you?", "Morning|Evening")}
<label for="rs">Favourite tool</label><div class="rs__control"><div class="rs__value"></div><input id="rs" role="combobox" aria-expanded="false"></div>
<span id="dl">Office</span><div id="dd" role="combobox" aria-labelledby="dl" tabindex="0">Select an option</div>
</form><script>
 const close = () => document.querySelectorAll(".pop").forEach(p => p.remove());
 const open = (items, choose) => { close(); const p = document.createElement("div"); p.className = "pop"; p.setAttribute("role", "grid");
   for (const t of items) { const o = document.createElement("div"); o.setAttribute("role", "gridcell"); o.textContent = t; o.addEventListener("mousedown", e => e.preventDefault()); o.addEventListener("click", () => { choose(t); close(); }); p.append(o); } document.body.append(p); };
 for (const i of document.querySelectorAll(".search")) { i.chosen = "";
   const list = () => { const after = i.dataset.after && document.getElementById(i.dataset.after); if (after && !after.chosen) return; if (i.dataset.typed && !i.value) return;
     setTimeout(() => { if (document.activeElement === i) open(i.dataset.items.split("|").filter(t => !i.value || (i.dataset.phrase ? [i.value.toLowerCase()] : i.value.toLowerCase().split(" ")).every(w => t.toLowerCase().includes(w))), t => { i.value = i.chosen = t; }); }, +(i.dataset.slow || 0)); };
   i.addEventListener("mousedown", list); i.addEventListener("input", () => { if (i.value !== i.chosen) i.chosen = ""; list(); });
   i.addEventListener("blur", e => { if (!e.isTrusted) return; if (!i.chosen) i.value = ""; close(); }); }
 const rs = document.getElementById("rs"); rs.addEventListener("mousedown", () => open(["Git", "Docker"], t => { rs.value = ""; document.querySelector(".rs__value").innerHTML = '<div class="rs__single-value">' + t + "</div>"; }));
 const dd = document.getElementById("dd"); dd.addEventListener("click", () => open(["Chicago office", "Austin office"], t => { dd.textContent = t; }));
 window.sent = [];
 window.chrome = { runtime: { sendMessage: (m, cb) => setTimeout(() => cb(m.type === "pg-profile" ? ${JSON.stringify(profile)} :
  m.type === "pg-answers" ? (sent = m.questions, { answers: [{ id: "shift", value: "Evening" }, { id: "rs", value: "Docker" }, { id: "dd", value: "Chicago office" }], unanswered: [] }) : { ok: true }), 5) } };
</script>`;
    await page.route("https://careers.acme.com/**", r => r.fulfill({ contentType: "text/html", body }));
    await page.goto("https://careers.acme.com/apply");
    await page.addScriptTag({ content: common });
    await page.addScriptTag({ content: pageFill });
    await page.waitForFunction(
      () =>
        /filled/.test(
          document.getElementById("jh-host")?.shadowRoot?.querySelector('[data-jh="status"]')?.textContent ||
            ""
        ),
      null,
      { timeout: 60000 }
    );

    const state = await page.evaluate(() => ({
      ...Object.fromEntries(
        ["a1", "a2", "a3", "n1", "n2", "n3", "n4", "emp", "jt", "emp2"].map(id => [
          id,
          document.getElementById(id).value
        ])
      ),
      ...Object.fromEntries([...document.querySelectorAll(".search")].map(i => [i.id, i.chosen])),
      rs: document.querySelector(".rs__value").textContent,
      dd: document.getElementById("dd").textContent,
      shiftOptions: sent.find(q => q.id === "shift")?.options
    }));
    assert.deepEqual(state, {
      a1: "J",
      a2: "D",
      a3: "Illinois",
      // Never guessed from the address or the user's own contact details
      n1: "",
      n2: "",
      n3: "",
      n4: "",
      emp: "Initech",
      jt: "Software Intern",
      emp2: "",
      city: "Deerfield",
      state: "Illinois",
      school: "University of Illinois - Chicago",
      smonth: "August",
      syear: "2023",
      wmonth: "June",
      vet: "",
      shift: "Evening",
      rs: "Docker",
      dd: "Chicago office",
      shiftOptions: ["Morning", "Evening"]
    });
  } finally {
    await browser.close();
  }
});

// SmartRecruiters / Tesla style: every question, choice and box in its own
// shadow root with the same ids and names, question text outside, and a
// bigger form of an earlier step still hidden on the page
test("Fill this page keeps questions apart when every choice is its own component", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const yesNo = (id, question, kind) =>
      `<div class="q" id="${id}"><p>${question} <b>*</b></p>${
        kind === "split"
          ? '<x-choice label="Yes"></x-choice><x-choice label="No"></x-choice>'
          : "<x-yesno></x-yesno>"
      }</div>`;
    const body = `<form style="display:none">${'<input name="old">'.repeat(30)}</form><main>
${yesNo("auth", "Are you legally authorized to work in the country where the job is located?", "split")}
${yesNo("spon", "Will you now or in the future require sponsorship?", "split")}
${yesNo("prev", "Have you previously worked for Intuitive?", "whole")}
<div class="q"><p>What is your State or Province? *</p><x-list data-items="Indiana|Illinois"></x-list></div>
<div class="q"><p>What is your postal code? *</p><x-text id="zip"></x-text><p>0/200</p></div>
${yesNo("enr", "Are you currently enrolled in a degree program?", "whole")}
<div class="q"><p>What is your gender? *</p><x-list data-items="Female|Male|Prefer not to answer"></x-list></div>
<x-check id="cert"><p>I certify that my answers are complete. *</p></x-check>
<x-check id="priv"><p>I agree to the privacy notice. *</p></x-check>
</main><script>
 const make = (name, html, after) => customElements.define(name, class extends HTMLElement { connectedCallback() { const r = this.attachShadow({ mode: "open" }); r.innerHTML = html(this); after?.(this, r); } });
 make("x-choice", el => '<span><input type="radio" id="radio" name="' + Math.random() + '"></span><span>' + el.getAttribute("label") + "</span>",
   (el, r) => r.querySelector("input").addEventListener("change", () => { el.parentElement.dataset.chosen = el.getAttribute("label"); }));
 make("x-yesno", () => '<label><input type="radio" name="group" value="Yes">Yes</label><label><input type="radio" name="group" value="No">No</label>',
   (el, r) => r.addEventListener("change", e => { el.parentElement.dataset.chosen = e.target.value; }));
 make("x-text", () => '<input id="input">');
 make("x-check", () => '<input type="checkbox" id="box"><slot></slot>');
 make("x-list", () => '<input id="input" role="combobox" readonly><div id="pop"></div>', (el, r) => { const i = r.querySelector("input"), p = r.querySelector("#pop");
   i.addEventListener("click", () => { p.innerHTML = el.dataset.items.split("|").map(t => '<div role="option">' + t + "</div>").join(""); });
   p.addEventListener("click", e => { i.value = e.target.textContent; p.innerHTML = ""; }); });
 const answers = { "legally authorized": "Yes", "sponsorship": "No", "previously worked": "No", "enrolled": "Yes", "I certify": "I certify that my answers are complete." };
 window.sent = [];
 window.chrome = { runtime: { sendMessage: (m, cb) => setTimeout(() => cb(
  m.type === "pg-profile" ? ${JSON.stringify({ ...PROFILE, address: { state: "Illinois", zipCode: "60015", country: "United States" } })} :
  m.type === "pg-answers" ? (sent = m.questions, { answers: m.questions.flatMap(q => { const k = Object.keys(answers).find(k => q.label.includes(k)); return k ? [{ id: q.id, value: answers[k] }] : []; }), unanswered: [] }) : { ok: true }), 5) } };
</script>`;
    await page.route("https://jobs.acme.com/**", r => r.fulfill({ contentType: "text/html", body }));
    await page.goto("https://jobs.acme.com/screening/1");
    await page.addScriptTag({ content: common });
    await page.addScriptTag({ content: pageFill });
    await page.waitForFunction(
      () =>
        /filled/.test(
          document.getElementById("jh-host")?.shadowRoot?.querySelector('[data-jh="status"]')?.textContent ||
            ""
        ),
      null,
      { timeout: 30000 }
    );
    const state = await page.evaluate(() => ({
      chosen: Object.fromEntries(
        ["auth", "spon", "prev", "enr"].map(id => [id, document.getElementById(id).dataset.chosen])
      ),
      lists: [...document.querySelectorAll("x-list")].map(l => l.shadowRoot.querySelector("input").value),
      zip: document.getElementById("zip").shadowRoot.querySelector("input").value,
      checks: ["cert", "priv"].map(
        id => document.getElementById(id).shadowRoot.querySelector("input").checked
      ),
      asked: sent.map(q => `${q.label} [${q.options.join("/")}]`),
      missing: [
        ...document.getElementById("jh-host").shadowRoot.querySelector('[data-jh="missing"]').children
      ].map(d => d.textContent)
    }));
    assert.deepEqual(state, {
      chosen: { auth: "Yes", spon: "No", prev: "No", enr: "Yes" },
      lists: ["Illinois", "Male"],
      zip: "60015",
      checks: [true, false],
      asked: [
        "Are you legally authorized to work in the country where the job is located? [Yes/No]",
        "Will you now or in the future require sponsorship? [Yes/No]",
        "Have you previously worked for Intuitive? [Yes/No]",
        "Are you currently enrolled in a degree program? [Yes/No]",
        "I certify that my answers are complete. [I certify that my answers are complete.]",
        "I agree to the privacy notice. [I agree to the privacy notice.]"
      ],
      missing: ["Still empty (1): go to the first ↓", "• I agree to the privacy notice."]
    });
  } finally {
    await browser.close();
  }
});

// A Greenhouse job the app never prepared (opened from Handshake): left
// alone until the user presses "Fill this page", then filled, and recorded
// when Greenhouse says thanks. "Attach" says nothing about which file.
test("Fill this page fills a Greenhouse job the app did not prepare", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const pick = (
      id,
      label,
      items,
      extra = ""
    ) => `<div class="select"><label for="${id}">${label}*</label><div class="select__control"><div class="select__value"></div>
<input id="${id}" role="combobox" aria-autocomplete="list" aria-required="true" data-items="${items}" ${extra}></div><input required tabindex="-1" aria-hidden="true" class="requiredInput"></div>`;
    const file = (id, title) =>
      `<div role="group" aria-labelledby="l-${id}"><div id="l-${id}">${title}</div><button type="button">Attach</button><label for="${id}" style="position:absolute;opacity:0">Attach</label><input id="${id}" type="file" style="position:absolute;opacity:0"></div>`;
    const body = `<title>Job Application for Intern at Acme</title><form id="application-form">
<label for="first_name">First Name*</label><input id="first_name" aria-required="true"><label for="last_name">Last Name*</label><input id="last_name" aria-required="true">
<label for="email">Email*</label><input id="email" aria-required="true">
${pick("country", "Country", "United Kingdom +44|United States +1|United States Minor Outlying Islands +1")}
${pick("candidate-location", "Location (City)", "Chicago, Illinois, United States|Chicago Heights, Illinois, United States", 'data-search="1"')}
${file("resume", "Resume/CV*")}${file("cover_letter", "Cover Letter")}
${pick("question_1", "Are you legally authorized to work in the United States?", "Yes|No")}
${pick("gender", "Gender", "Male|Female|Decline To Self Identify")}
<button type="button" id="submit">Submit application</button></form><script>
 for (const i of document.querySelectorAll("[data-items]")) {
   const control = i.closest(".select__control"), close = () => document.querySelectorAll(".menu").forEach(m => m.remove());
   const open = () => { close(); const items = i.dataset.items.split("|").filter(t => t.toLowerCase().includes(i.value.toLowerCase())); if (i.dataset.search && !i.value) return;
     const m = document.createElement("div"); m.className = "menu"; m.id = "menu-" + i.id; m.setAttribute("role", "listbox"); i.setAttribute("aria-controls", m.id);
     if (!items.length) m.textContent = "No options";
     for (const t of items) { const o = document.createElement("div"); o.setAttribute("role", "option"); o.textContent = t; o.addEventListener("click", () => { control.querySelector(".select__value").innerHTML = '<div class="select__single-value">' + t + "</div>"; i.value = ""; close(); }); m.append(o); } control.after(m); };
   control.addEventListener("mousedown", open); i.addEventListener("input", () => setTimeout(open, i.dataset.search ? 500 : 0));
   i.addEventListener("blur", () => { i.value = ""; close(); });
 }
 document.getElementById("first_name").__reactFiber = {};
 document.getElementById("submit").addEventListener("click", () => { document.getElementById("application-form").remove(); document.body.insertAdjacentHTML("beforeend", "<h1>Thank you for applying.</h1>"); });
 window.messages = [];
 window.chrome = { runtime: { sendMessage: (m, cb) => { messages.push(m); setTimeout(() => cb?.(
  m.type === "gh-data" ? { none: true } :
  m.type === "pg-profile" ? ${JSON.stringify({ ...PROFILE, address: { city: "Chicago", state: "IL", zipCode: "60601", country: "United States" } })} :
  m.type === "pg-resume" ? { base64: btoa("%PDF-1.4"), name: "resume.pdf" } :
  m.type === "pg-answers" ? { id: 7, answers: [{ id: "question_1", value: "Yes" }], unanswered: [] } : { ok: true }), 5); } } };
</script>`;
    await page.route("https://job-boards.greenhouse.io/**", r =>
      r.fulfill({ contentType: "text/html", body })
    );
    await page.goto("https://job-boards.greenhouse.io/embed/job_app?for=acme&token=123&gh_src=handshake");
    await page.addScriptTag({ content: common });
    await page.addScriptTag({ content: greenhouseFill });
    await page.waitForFunction(() => window.__jhGreenhouse === "none");
    // Only looking at the job changes nothing
    assert.equal(await page.inputValue("#first_name"), "");

    await page.addScriptTag({ content: pageFill });
    await page.waitForFunction(
      () =>
        /filled/.test(
          document.getElementById("jh-host")?.shadowRoot?.querySelector('[data-jh="status"]')?.textContent ||
            ""
        ),
      null,
      { timeout: 30000 }
    );
    const state = await page.evaluate(() => ({
      first: document.getElementById("first_name").value,
      email: document.getElementById("email").value,
      chosen: Object.fromEntries(
        [...document.querySelectorAll("[data-items]")].map(i => [
          i.id,
          i.closest(".select__control").querySelector(".select__single-value")?.textContent
        ])
      ),
      resume: document.getElementById("resume").files[0]?.name,
      letter: document.getElementById("cover_letter").files.length,
      address: messages.find(m => m.type === "pg-answers").url,
      missing: document.getElementById("jh-host").shadowRoot.querySelector('[data-jh="missing"]').textContent
    }));
    assert.deepEqual(state, {
      first: "J",
      email: "j@x.com",
      chosen: {
        country: "United States +1",
        "candidate-location": "Chicago, Illinois, United States",
        question_1: "Yes",
        gender: "Male"
      },
      resume: "resume.pdf",
      letter: 0,
      address: "https://job-boards.greenhouse.io/acme/jobs/123",
      missing: ""
    });

    await page.click("#submit");
    await page.waitForFunction(() => messages.some(m => m.type === "gh-submitted"), null, { timeout: 8000 });
  } finally {
    await browser.close();
  }
});

// A Lever job the app never prepared: heavy stars, the resume reader that
// writes the name itself, the location list, and race shown only after
// "Hispanic or Latino?" is answered
test("Fill this page fills a Lever job the app did not prepare", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const q = (label, field) =>
      `<li class="application-question"><label><div class="application-label">${label}</div><div class="application-field">${field}</div></label></li>`;
    const body = `<title>Acme - Intern</title><form id="application-form"><ul>
${q('Resume/CV<span class="required">✱</span>', '<a>ATTACH RESUME/CV</a><span id="state"></span><input type="file" name="resume" id="resume-upload-input" style="opacity:0">')}
${q('Full name<span class="required">✱</span>', '<input type="text" name="name" required>')}
${q('Email<span class="required">✱</span>', '<input type="email" name="email" required>')}
${q("Current location", '<input type="text" id="location-input" name="location"><input type="hidden" id="selected-location" name="selectedLocation"><div id="places"></div>')}
${q("Current company", '<input type="text" name="org">')}
${q("LinkedIn URL", '<input type="text" name="urls[LinkedIn]">')}</ul>
<li class="application-question custom-question"><div class="application-label"><div class="text">Are you authorized to work in the US?<span class="required">✱</span></div></div>
<div class="application-field"><ul><li><label><input type="radio" name="cards[a][field0]" value="Yes" required><span>Yes</span></label></li><li><label><input type="radio" name="cards[a][field0]" value="No" required><span>No</span></label></li></ul></div></li>
<label for="hisp">Are you Hispanic or Latino?</label><select id="hisp"><option value="">Select ...</option><option>Yes</option><option>No</option></select><div id="more"></div>
</form><script>
 document.getElementById("resume-upload-input").addEventListener("change", () => setTimeout(() => { document.querySelector("[name=name]").value = "Wrong Name"; document.getElementById("state").textContent = "Success!"; setTimeout(() => { document.querySelector("[name=name]").value = ""; }, 1500); }, 800));
 const loc = document.getElementById("location-input"), places = document.getElementById("places");
 loc.addEventListener("input", () => { places.innerHTML = loc.value.length > 2 ? '<div class="dropdown-location">Chicago, ON, Canada</div><div class="dropdown-location">Chicago, IL, USA</div>' : ""; });
 places.addEventListener("mousedown", e => { loc.value = e.target.textContent; document.getElementById("selected-location").value = JSON.stringify({ name: e.target.textContent }); places.innerHTML = ""; });
 document.getElementById("hisp").addEventListener("change", () => { document.getElementById("more").innerHTML = '<label for="race">Please identify your race</label><select id="race"><option value="">Select ...</option><option>Asian</option><option>White</option></select>'; });
 window.messages = [];
 window.chrome = { runtime: { sendMessage: (m, cb) => { messages.push(m); setTimeout(() => cb?.(
  m.type === "pg-profile" ? ${JSON.stringify({ ...PROFILE, address: { city: "Chicago", state: "IL", country: "United States" }, eeo: { hispanicEthnicity: "No", race: "White" } })} :
  m.type === "pg-resume" ? { base64: btoa("%PDF-1.4"), name: "resume.pdf" } :
  m.type === "pg-answers" ? { id: 9, answers: m.questions.filter(q => /authorized/.test(q.label)).map(q => ({ id: q.id, value: "Yes" })), unanswered: [] } : { ok: true }), 5); } } };
</script>`;
    await page.route("https://jobs.lever.co/**", r =>
      r.fulfill({ contentType: "text/html; charset=utf-8", body })
    );
    await page.goto("https://jobs.lever.co/acme/1b2c/apply");
    await page.addScriptTag({ content: common });
    await page.addScriptTag({ content: pageFill });
    await page.waitForFunction(
      () =>
        /filled/.test(
          document.getElementById("jh-host")?.shadowRoot?.querySelector('[data-jh="status"]')?.textContent ||
            ""
        ),
      null,
      { timeout: 40000 }
    );
    const state = await page.evaluate(() => {
      const v = name => document.querySelector(`[name="${name}"]`).value;
      return {
        name: v("name"),
        email: v("email"),
        org: v("org"),
        linkedin: v("urls[LinkedIn]"),
        location: JSON.parse(v("selectedLocation") || "{}").name,
        resume: document.getElementById("resume-upload-input").files[0]?.name,
        auth: document.querySelector("input[type=radio]:checked")?.value,
        hispanic: document.getElementById("hisp").value,
        race: document.getElementById("race")?.value,
        asked: messages
          .find(m => m.type === "pg-answers")
          .questions.map(q => `${q.label}${q.required ? " *" : ""}`),
        missing: document.getElementById("jh-host").shadowRoot.querySelector('[data-jh="missing"]')
          .textContent
      };
    });
    assert.deepEqual(state, {
      name: "J D",
      email: "j@x.com",
      org: "Initech",
      linkedin: "https://www.linkedin.com/in/j",
      location: "Chicago, IL, USA",
      resume: "resume.pdf",
      auth: "Yes",
      hispanic: "No",
      race: "White",
      asked: ["Are you authorized to work in the US? *"],
      missing: ""
    });
  } finally {
    await browser.close();
  }
});

// Built like SmartRecruiters (texts handed down through slots, choices
// that are components themselves), Rippling (dropdowns named only
// "Select", the question far above) and Airtable (rich text boxes)
test("Fill this page reads slotted labels, unnamed and button dropdowns, and rich text boxes", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const radios = (id, question, choices, required = "") =>
      `<y-radios id="${id}" ${required}><span slot="content">${question}</span>${choices
        .map(c => `<y-radio role="radio" aria-checked="false" label="${c}"></y-radio>`)
        .join("")}</y-radios>`;
    const select = (
      id,
      question
    ) => `<section><div><p>${question}</p></div>${"<div>".repeat(6)}<div id="${id}" role="combobox" aria-label="Select"
 aria-required="true" aria-haspopup="listbox" tabindex="0" data-items="Yes|No"><p>Select</p></div>${"</div>".repeat(6)}</section>`;
    const editor = (id, label) =>
      `<div><span id="l-${id}">${label}</span><div id="${id}" role="textbox" contenteditable="true" aria-required="true" aria-labelledby="l-${id}"><p><br></p></div></div>`;
    const body = `<main>
${radios("auth", "Are you authorized to work in the job's location?", ["Yes", "No"], "required")}
${radios("hisp", "Are you Hispanic or Latino?", ["Yes", "No"])}
${radios("pvet", "Are you a protected veteran?", ["Yes", "No", "Prefer not to answer"])}
${radios("vet", "Are you a veteran?", ["Yes", "No"])}
<y-number id="pay"><span slot="content">Salary expectation per year</span></y-number>
${select("onsite", "Are you able to work onsite 5 days/week?")}
${select("hear", "How did you hear about Acme?")}
<y-select id="code"></y-select>
<button type="button" id="lang" aria-haspopup="listbox" aria-label="Language">English</button>
${editor("built", "Tell us about something you built")}
${editor("why", "Why this company?")}
<button type="button" id="send">Submit</button></main><script>
 const make = (name, html, after) => customElements.define(name, class extends HTMLElement { connectedCallback() { const r = this.attachShadow({ mode: "open" }); r.innerHTML = html(this); after?.(this, r); } });
 const star = el => el.hasAttribute("required") ? '<span aria-hidden="true">*</span>' : "";
 make("y-label", () => "<span><slot></slot></span>");
 make("y-radio", el => "<y-label>" + el.getAttribute("label") + "</y-label>", el => el.addEventListener("click", () => {
   for (const other of el.parentElement.querySelectorAll("y-radio")) other.setAttribute("aria-checked", String(other === el)); }));
 make("y-radios", el => '<label id="x-label"><y-label><slot name="content"></slot>' + star(el) + '</y-label></label><fieldset role="radiogroup" aria-labelledby="x-label"><slot></slot></fieldset>');
 make("y-number", () => '<label for="n"><y-label><slot name="content"></slot><span aria-hidden="true">*</span></y-label></label><input id="n" type="number">');
 make("y-option", () => '<div role="option"><slot></slot></div>');
 make("y-select", () => '<button role="combobox" aria-haspopup="listbox" aria-label="Country code"></button><div id="menu"></div>', (el, r) => {
   const menu = r.getElementById("menu"), button = r.querySelector("button");
   button.addEventListener("click", () => { menu.innerHTML = ["Canada", "United Kingdom", "United States"].map(t => "<y-option>" + t + "</y-option>").join(""); });
   menu.addEventListener("click", e => { button.textContent = e.target.closest("y-option").textContent; menu.innerHTML = ""; }); });
 for (const box of document.querySelectorAll("[data-items]")) box.addEventListener("click", () => {
   document.querySelector(".pop")?.remove(); const pop = document.createElement("div"); pop.className = "pop";
   for (const t of box.dataset.items.split("|")) { const o = document.createElement("div"); o.setAttribute("role", "option"); o.textContent = t; o.addEventListener("click", () => { box.textContent = t; pop.remove(); }); pop.append(o); }
   document.body.append(pop); });
 document.addEventListener("keydown", e => { if (e.key === "Escape") document.querySelector(".pop")?.remove(); });
 window.typed = []; window.pressed = 0; window.messages = [];
 document.getElementById("built").addEventListener("input", e => typed.push(e.inputType));
 document.getElementById("send").addEventListener("click", () => pressed++);
 const answers = { "authorized to work": "Yes", "Salary": "90000", "onsite": "Yes", "something you built": "A SECRETDRAFT compiler." };
 window.chrome = { runtime: { sendMessage: (m, cb) => { messages.push(m); setTimeout(() => cb?.(
  m.type === "pg-profile" ? ${JSON.stringify({ ...PROFILE, address: { country: "United States" }, eeo: { hispanicEthnicity: "No", veteranStatus: "I am not a protected veteran" } })} :
  m.type === "pg-answers" ? { id: 1, unanswered: [], answers: m.questions.flatMap(q => { const k = Object.keys(answers).find(k => q.label.includes(k)); return k ? [{ id: q.id, value: answers[k] }] : []; }) } : { ok: true }), 5); } } };
</script>`;
    await page.route("https://jobs.example.com/**", r => r.fulfill({ contentType: "text/html", body }));
    await page.goto("https://jobs.example.com/screening");
    await page.addScriptTag({ content: common });
    await page.addScriptTag({ content: pageFill });
    await page.waitForFunction(() => messages.some(m => m.type === "pg-report"), null, { timeout: 30000 });
    const state = await page.evaluate(() => ({
      chosen: Object.fromEntries(
        ["auth", "hisp", "pvet", "vet"].map(id => [
          id,
          document.querySelector(`#${id} [aria-checked="true"]`)?.getAttribute("label") ?? ""
        ])
      ),
      pay: document.getElementById("pay").shadowRoot.querySelector("input").value,
      code: document.getElementById("code").shadowRoot.querySelector("button").textContent,
      ...Object.fromEntries(
        ["onsite", "hear", "lang", "built", "why"].map(id => [
          id,
          document.getElementById(id).innerText.trim()
        ])
      ),
      typed,
      pressed,
      asked: messages
        .find(m => m.type === "pg-answers")
        .questions.map(q => `${q.label}${q.required ? " *" : ""} [${q.options.join("/")}]`),
      unseen: messages.find(m => m.type === "pg-report").unseen,
      missing: [
        ...document.getElementById("jh-host").shadowRoot.querySelector('[data-jh="missing"]').children
      ]
        .slice(1)
        .map(d => d.textContent)
    }));
    assert.deepEqual(state, {
      // "Not a protected veteran" does not answer "Are you a veteran?"
      chosen: { auth: "Yes", hisp: "No", pvet: "No", vet: "" },
      pay: "90000",
      code: "United States",
      onsite: "Yes",
      hear: "Select",
      lang: "English",
      built: "A SECRETDRAFT compiler.",
      why: "",
      typed: ["insertText"],
      pressed: 0,
      asked: [
        "Are you able to work onsite 5 days/week? * [Yes/No]",
        "How did you hear about Acme? * [Yes/No]",
        "Tell us about something you built * []",
        "Why this company? * []",
        // Boxes inside components are read after the page's own
        "Salary expectation per year * []",
        "Are you authorized to work in the job's location? * [Yes/No]"
      ],
      unseen: [],
      missing: ["• How did you hear about Acme?", "• Why this company?"]
    });

    // What is written in a rich text box is never saved with the form
    const structure = await page.evaluate(() => window.__jobHunterCommon.pageStructure());
    assert.match(structure, /Tell us about something you built/);
    assert.doesNotMatch(structure, /SECRETDRAFT/);
  } finally {
    await browser.close();
  }
});

// The report for fixing forms: what was filled, missed, not seen, and what
// the user did by hand. Names and results only, never an answer.
test("the form report says what was filled, missed, not seen and changed, without answers", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const body = `<title>Form</title><form onsubmit="return false">
<label for="fn">First name*</label><input id="fn"><label for="em">Email*</label><input id="em">
<label for="st">State*</label><select id="st"><option value="">Select</option><option>Ontario</option><option>Quebec</option></select>
<label for="pet">Favourite pet*</label><input id="pet">
<label for="pre">Source</label><input id="pre" value="SECRETPREFILLED">
<span id="la">Age Range</span><div role="combobox" tabindex="0" id="age" aria-labelledby="la age">18-24</div>
<div contenteditable="true">These questions are voluntary.</div><div><p>Pick your skills</p><div role="checkbox" aria-checked="false" style="width:20px;height:20px">x</div></div>
<button type="submit">Submit</button></form><script>
 window.messages = [];
 window.chrome = { runtime: { sendMessage: (m, cb) => { messages.push(m); setTimeout(() => cb?.(
  m.type === "pg-profile" ? ${JSON.stringify({ ...PROFILE, firstName: "Zebedee", address: { city: "Chicago", state: "IL", country: "United States" } })} :
  m.type === "pg-resume" ? { error: "none" } : m.type === "pg-answers" ? { id: 1, answers: [], unanswered: [] } : { ok: true }), 5); } } };
</script>`;
    await page.route("https://careers.example.com/**", r => r.fulfill({ contentType: "text/html", body }));
    await page.goto("https://careers.example.com/apply");
    await page.addScriptTag({ content: common });
    await page.addScriptTag({ content: pageFill });
    await page.waitForFunction(() => messages.some(m => m.type === "pg-report"), null, { timeout: 30000 });
    const outcomes = report => Object.fromEntries(report.fields.map(f => [f.label, f.outcome]));
    const first = await page.evaluate(() => messages.find(m => m.type === "pg-report"));
    assert.deepEqual(outcomes(first), {
      "First name": "filled",
      Email: "filled",
      State: "could_not_fill",
      "Favourite pet": "empty",
      Source: "already",
      "Age Range": "already"
    });
    assert.deepEqual(
      first.unseen.map(u => u.type),
      ["checkbox"]
    );
    assert.match(first.structure, /Favourite pet/);

    await page.fill("#pet", "SECRETPET");
    await page.fill("#fn", "SECRETNAME");
    await page.click("button[type=submit]");
    await page.waitForFunction(() => messages.some(m => m.type === "pg-report" && m.finished));
    const reports = await page.evaluate(() => messages.filter(m => m.type === "pg-report"));
    const last = reports.at(-1);
    assert.equal(last.id, first.id);
    assert.deepEqual(
      [outcomes(last)["First name"], outcomes(last)["Favourite pet"], outcomes(last).Email],
      ["corrected", "by_you", "filled"]
    );
    assert.doesNotMatch(
      JSON.stringify(reports.map(({ structure, ...r }) => r)),
      /SECRET|Zebedee|j@x\.com|18-24/
    );
  } finally {
    await browser.close();
  }
});
