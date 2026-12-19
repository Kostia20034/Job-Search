// The database rules, in a real PostgreSQL: the tables from sql/, the
// permanent history of sent applications, job claiming by parallel
// workers, and which jobs may be picked (duplicates, filters, clearance).
//
// Runs only with TEST_DATABASE_URL pointing at a database whose name ends
// in "_test" (CI sets one up). It wipes that database first, so it refuses
// any other name and never touches the app's own database.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { copyFile, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";

const url = process.env.TEST_DATABASE_URL;
const skip = url ? false : "set TEST_DATABASE_URL (a *_test database) to run";
if (url && !/_test$/.test(new URL(url).pathname)) throw new Error("TEST_DATABASE_URL must name a database ending in _test");

let client: pg.Client;
let repo: typeof import("../src/database/applicationRepository.js");
let eligible: string;

before(async () => {
  if (!url) return;
  process.env.DATABASE_URL = url;
  client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  // Exactly what npm run setup runs, on an empty database (a new install)
  const { sqlFiles } = await import("../src/database/sqlFiles.js");
  for (const file of await sqlFiles()) await client.query(await readFile(path.join("sql", file), "utf8"));
  repo = await import("../src/database/applicationRepository.js");
  eligible = (await import("../src/filters/eligibility.js")).ELIGIBLE_JOB_SQL;
});

after(async () => {
  if (!url) return;
  await client.end();
  await (await import("../src/database/connection.js")).pool.end();
});

let seq = 0;
async function addJob(company: string, title: string, locations: string[], extra: { description?: string; category?: string; feed?: string } = {}) {
  seq++;
  const { rows } = await client.query(
    `INSERT INTO jobs (source_feed, external_id, company_name, title, category, locations, application_url, active, is_visible, description)
     VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, TRUE, $8) RETURNING id`,
    [extra.feed ?? "internships", `ext-${seq}`, company, title, extra.category ?? "Software Engineering", locations,
     `https://boards.greenhouse.io/${company.toLowerCase()}/jobs/${seq}`, extra.description ?? null]);
  return String(rows[0].id);
}

async function addApplication(jobId: string, company: string, title: string, status = "queued") {
  const { rows } = await client.query(
    `INSERT INTO applications (job_id, company_name, title, application_url, status, form_data)
     VALUES ($1, $2, $3, $4, $5, '{"approval":{"via":"button"}}') RETURNING id, application_url`,
    [jobId, company, title, `https://boards.greenhouse.io/${company.toLowerCase()}/jobs/app-${jobId}`, status]);
  return rows[0] as { id: number; application_url: string };
}

// Settings are read over profile.json in the working folder: the example
// one, not the owner's own. Returns the way back.
async function useExampleProfile() {
  const home = process.cwd();
  const folder = await mkdtemp(path.join(tmpdir(), "profile-"));
  await copyFile("profile.example.json", path.join(folder, "profile.json"));
  process.chdir(folder);
  return () => process.chdir(home);
}

async function eligibleIds() {
  const { rows } = await client.query(`SELECT j.id::text AS id FROM jobs j WHERE ${eligible}`);
  return new Set(rows.map(r => r.id as string));
}

test("a sent application is kept in the history, once, even after cleanup", { skip }, async () => {
  const job = await addJob("Acme", "Software Engineer Intern", ["Chicago, IL"]);
  const app = await addApplication(job, "Acme", "Software Engineer Intern");
  const count = async () => Number((await client.query("SELECT count(*) FROM submissions WHERE application_url = $1", [app.application_url])).rows[0].count);

  assert.equal(await count(), 0, "not sent yet");
  await client.query("UPDATE applications SET status = 'submitted' WHERE id = $1", [app.id]);
  await client.query("UPDATE applications SET status = 'submitted' WHERE id = $1", [app.id]);
  assert.equal(await count(), 1, "one history row, however often it is marked");

  const { rows } = await client.query("SELECT platform, via FROM submissions WHERE application_url = $1", [app.application_url]);
  assert.deepEqual(rows[0], { platform: "greenhouse", via: "button" });

  await client.query("DELETE FROM applications WHERE id = $1", [app.id]);
  assert.equal(await count(), 1, "deleting the application keeps the history");
});

test("parallel workers never claim the same application", { skip }, async () => {
  await client.query("UPDATE applications SET status = 'failed' WHERE status = 'queued'");
  for (let i = 0; i < 5; i++) {
    const job = await addJob(`Claim${i}`, "Backend Intern", []);
    await addApplication(job, `Claim${i}`, "Backend Intern");
  }
  const claimed = await Promise.all(Array.from({ length: 8 }, () => repo.claimNextApplication()));
  const ids = claimed.filter(Boolean).map(a => a.id);
  assert.equal(ids.length, 5, "each queued application claimed once; the extra workers get nothing");
  assert.equal(new Set(ids).size, 5, "no application claimed twice");
  assert.ok(claimed.filter(Boolean).every(a => a.status === "processing"));
});

test("a repost of a job already applied to is not picked; the same title elsewhere is", { skip }, async () => {
  const first = await addJob("Globex", "Data Engineer Intern", ["Austin, TX"]);
  await addApplication(first, "Globex", "Data Engineer Intern", "submitted");
  const repost = await addJob("GLOBEX", "Data Engineer Intern", ["Austin, TX", "Remote"]);
  const otherCity = await addJob("Globex", "Data Engineer Intern", ["Boston, MA"]);
  const ids = await eligibleIds();
  assert.ok(!ids.has(first), "already applied");
  assert.ok(!ids.has(repost), "same company, title and a city in common");
  assert.ok(ids.has(otherCity), "same title in another city is a different job");
});

test("the daily run leaves old postings out, unless any age is allowed", { skip }, async () => {
  const posted = async (company: string, days: number | null) => {
    const id = await addJob(company, "Software Engineer Intern", ["Chicago, IL"]);
    await client.query("UPDATE jobs SET posted_at = current_date - $2::int WHERE id = $1", [id, days]);
    return id;
  };
  const [today, edge, old, unknown] = [await posted("AgeNew", 0), await posted("AgeEdge", 14), await posted("AgeOld", 15), await posted("AgeUnknown", null)];
  const picked = async (days: number) => {
    const ids = new Set((await repo.dailyCandidates(days)).map(j => String(j.id)));
    return [today, edge, old, unknown].map(id => ids.has(id));
  };
  assert.deepEqual(await picked(14), [true, true, false, false]);
  assert.deepEqual(await picked(0), [true, true, true, true]);
});

test("Today leaves old company-site jobs out too", { skip }, async () => {
  const { todayJobs } = await import("../src/api/todayJobs.js");
  const back = await useExampleProfile();
  try {
    const ids: number[] = [];
    for (const days of [0, 14, 15]) {
      const id = await addJob(`Site${days}`, "Software Engineer Intern", ["Chicago, IL"]);
      await client.query("UPDATE jobs SET posted_at = current_date - $2::int, application_url = $3 WHERE id = $1", [id, days, `https://careers.site${days}.com/jobs/${id}`]);
      ids.push(Number(id));
    }
    const shown = async () => { const list = (await todayJobs(30)).map(j => j.id); return ids.map(id => list.includes(id)); };
    assert.deepEqual(await shown(), [true, true, false]);
    await client.query(`INSERT INTO settings (name, value) VALUES ('app', '{"dailyRun": {"maxAgeDays": 0}}')`);
    assert.deepEqual(await shown(), [true, true, true]);
  } finally {
    back();
    await client.query("DELETE FROM settings WHERE name = 'app'");
  }
});

test("a Greenhouse job the user opened by themselves is filled, recorded, never sent twice", { skip }, async () => {
  const { pageAnswers, pageUrl, markPageSubmitted } = await import("../src/api/pageApplications.js");
  const { greenhouseApplicationId } = await import("../src/api/greenhouseExtension.js");
  const back = await useExampleProfile();
  const row = async (id: number) => (await client.query("SELECT * FROM applications WHERE id = $1", [id])).rows[0];
  const fill = (url: string, title = "") => pageAnswers(pageUrl(url, { jobUrl: "https://app.joinhandshake.com/jobs/1" }), title, []);
  try {
    // Unknown to the app: company and title from Greenhouse's own title
    const form = "https://job-boards.greenhouse.io/handshakeco/jobs/900001";
    const made = await fill(form, "Job Application for Software Intern at Handshake Co");
    const created = await row(made.id);
    assert.deepEqual([created.company_name, created.title, created.status], ["Handshake Co", "Software Intern", "manual_review"]);
    // The same job on the old address is the same application
    assert.equal((await fill("https://boards.greenhouse.io/handshakeco/jobs/900001")).id, made.id);
    // Greenhouse's thanks, also from the embedded form, finds it
    assert.equal(await greenhouseApplicationId("https://job-boards.greenhouse.io/embed/job_app?for=handshakeco&token=900001"), made.id);
    assert.equal((await markPageSubmitted(form)).ok, true);
    assert.equal((await fill(form)).submitted, true);

    const add = async (job: number, status: string, data: object) => (await client.query(
      `INSERT INTO applications (job_id, company_name, title, application_url, status, form_data) VALUES ($1, 'Acme', 'Intern', $2, $3, $4) RETURNING id`,
      [`gh-${job}`, `https://boards.greenhouse.io/acme/jobs/${job}`, status, JSON.stringify(data)])).rows[0].id as number;
    // Lever the same way, found again by its thanks page
    const { openApplicationFor } = await import("../src/database/manualApplications.js");
    const lever = "https://jobs.lever.co/leverco/1b2c3d4e-0000-4000-8000-000000000001";
    const sent = await fill(`${lever}/apply?lever-source=Handshake`, "Lever Co - Data Intern");
    assert.deepEqual([(await row(sent.id)).company_name, (await row(sent.id)).title], ["Lever Co", "Data Intern"]);
    assert.equal(await openApplicationFor(`${lever}/thanks`), Number(sent.id));

    // Waiting for the app: the user took it over
    const queued = await add(900002, "queued", {});
    await fill("https://job-boards.greenhouse.io/acme/jobs/900002");
    assert.equal((await row(queued)).status, "manual_review");
    // Prepared by the app: what it saved is not changed
    const data = { answers: [{ id: "question_1", value: "Yes" }], platform: "greenhouse" };
    const prepared = await add(900003, "ready_for_review", data);
    await fill("https://job-boards.greenhouse.io/acme/jobs/900003");
    assert.deepEqual([(await row(prepared)).status, (await row(prepared)).form_data], ["ready_for_review", data]);
  } finally {
    back();
  }
});

test("Form filling counts what was filled, missed and not seen", { skip }, async () => {
  const { saveFillReport, fillSummary, fillReportText } = await import("../src/database/fillReports.js");
  const f = (label: string, outcome: string, required = true) => ({ label, type: "text", required, outcome });
  const url = "https://jobs.example.com/apply/1?token=secret";
  const first = [f("Email", "filled"), f("Why us", "draft"), f("Age", "empty"), f("Country", "already"), f("Nickname", "empty", false), f("Bad", "nonsense")];
  assert.equal(await saveFillReport(url, { id: "report-0001", fields: first, unseen: [{ label: "Skills", type: "listbox" }] }), true);
  let s = await fillSummary();
  assert.deepEqual([s.count, s.filled, s.required], [1, 2, 3]);
  assert.deepEqual(s.forms[0]!.missed.map(m => `${m.label}: ${m.why}`), ["Age: empty", "Skills: unseen"]);
  // Pressing Submit updates the same form; a changed answer was not right
  await saveFillReport(url, { id: "report-0001", finished: true, fields: [f("Email", "corrected"), f("Why us", "draft"), f("Age", "by_you")] });
  s = await fillSummary();
  assert.deepEqual([s.count, s.filled, s.required, s.forms[0]!.finished], [1, 1, 3, true]);
  assert.doesNotMatch(await fillReportText(), /secret/);
  // Workday: the first report of a step stays
  await saveFillReport(url, { id: "report-0002", fields: [f("City", "empty")] }, true);
  await saveFillReport(url, { id: "report-0002", fields: [f("City", "filled")] }, true);
  assert.equal((await fillSummary()).filled, 1);
  assert.equal(await saveFillReport(url, { id: "x", fields: first }), false);
});

test("an email check leaves its time and why it failed", { skip }, async () => {
  const { checkReplies, lastEmailCheck } = await import("../src/services/gmailResponses.js");
  await client.query(`INSERT INTO submissions (application_url, job_id, company_name, title, platform, submitted_at, via)
    VALUES ('https://example.com/mail', 'mail-1', 'Mailco', 'Engineer', 'other', NOW(), 'user') ON CONFLICT DO NOTHING`);
  const real = globalThis.fetch;
  // Google never gets a real request here
  let works = false;
  globalThis.fetch = (async (url: any) => String(url).includes("/token")
    ? new Response('{"access_token":"t"}') : works ? new Response('{"messages":[]}') : new Response("{}", { status: 500 })) as typeof fetch;
  try {
    await assert.rejects(checkReplies(), /500/);
    assert.match((await lastEmailCheck())!.problem!, /500/);
    works = true;
    assert.equal((await checkReplies()).checked, 0);
    assert.equal((await lastEmailCheck())!.problem, null);
  } finally {
    globalThis.fetch = real;
    await client.query("DELETE FROM submissions WHERE job_id = 'mail-1'");
  }
});

test("jobs that need a security clearance are never picked", { skip }, async () => {
  const cleared = await addJob("Initech", "Software Engineer Intern", [], { description: "Applicants must hold an active Secret security clearance." });
  const open = await addJob("Initech", "Platform Engineer Intern", [], { description: "Build internal tools in Go." });
  const ids = await eligibleIds();
  assert.ok(!ids.has(cleared));
  assert.ok(ids.has(open));
});

test("the user decides about other countries and clearance jobs", { skip }, async () => {
  const toronto = await addJob("Umbrella", "Software Engineer Intern", ["Toronto, ON, Canada"]);
  const chicago = await addJob("Umbrella", "Software Engineer Intern II", ["Toronto, ON, Canada", "Chicago, IL"]);
  const cleared = await addJob("Umbrella", "Software Engineer Intern III", ["Austin, TX"], { description: "Secret clearance required." });
  const shown = async () => { const ids = await eligibleIds(); return [toronto, chicago, cleared].map(id => ids.has(id)); };
  assert.deepEqual(await shown(), [false, true, false], "never saved: as before");
  const save = (value: object) => client.query(
    `INSERT INTO settings (name, value) VALUES ('job_filters', $1) ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(value)]);
  try {
    await save({ titleWords: [] });
    assert.deepEqual(await shown(), [false, true, false], "saved before these existed: as before");
    await save({ usOnly: false });
    assert.deepEqual(await shown(), [true, true, false]);
    await save({ hideClearance: false });
    assert.deepEqual(await shown(), [false, true, true]);
  } finally {
    await client.query("DELETE FROM settings WHERE name = 'job_filters'");
  }
});

test("the user's job filters are applied in SQL", { skip }, async () => {
  const backend = await addJob("Hooli", "Backend Engineer Intern", ["Seattle, WA"]);
  const senior = await addJob("Hooli", "Senior Backend Engineer", ["Seattle, WA"]);
  const design = await addJob("Hooli", "Product Designer Intern", ["Seattle, WA"], { category: "Product" });
  const newGrad = await addJob("Hooli", "Backend Engineer, New Grad", ["Seattle, WA"], { feed: "newGrad" });
  const farAway = await addJob("Hooli", "Backend Engineer Intern II", ["Miami, FL"]);
  const filters = { types: ["internships"], fields: ["Software"], titleWords: ["backend"], excludeWords: ["senior"], places: ["Seattle", "Remote"] };
  await client.query(
    `INSERT INTO settings (name, value) VALUES ('job_filters', $1)
     ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(filters)]);
  try {
    const ids = await eligibleIds();
    assert.ok(ids.has(backend), "matches every filter");
    assert.ok(!ids.has(senior), "skipped title word");
    assert.ok(!ids.has(design), "other field and no wanted title word");
    assert.ok(!ids.has(newGrad), "new grad not wanted");
    assert.ok(!ids.has(farAway), "not in a chosen place");

    // A user's words are data, never SQL
    await client.query("UPDATE settings SET value = $1 WHERE name = 'job_filters'", [JSON.stringify({ titleWords: ["c++", "'); DROP TABLE jobs; --"] })]);
    await eligibleIds();
    assert.equal(Number((await client.query("SELECT count(*) FROM jobs")).rows[0].count) > 0, true);
  } finally {
    await client.query("DELETE FROM settings WHERE name = 'job_filters'");
  }
});

test("queued Greenhouse sends keep Apply approval and respect revocation and Cancel", { skip }, async () => {
  const { dueSends, claimSend, cancelSend } = await import("../src/database/sendQueue.js");
  async function queue(via: string) {
    const job = await addJob("Queue", "Intern", []);
    const { id } = await addApplication(job, "Queue", "Intern", "ready_for_review");
    await client.query(`UPDATE applications SET form_data = jsonb_build_object(
      'sendVia', $2::text, 'sendAt', NOW() - interval '1 minute') WHERE id = $1`, [id, via]);
    return Number(id);
  }
  const picked = await queue("choice");
  const disabled = await queue("auto");
  const cancelled = await queue("auto");
  const active = await queue("auto");
  const due = await dueSends();
  assert.deepEqual(due.find(row => row.id === picked), { id: picked, via: "choice" });
  assert.ok(await claimSend(picked, "choice", false));
  assert.equal(await claimSend(disabled, "auto", false), undefined);
  assert.ok((await cancelSend(cancelled)).ok);
  assert.equal(await claimSend(cancelled, "auto", true), undefined);
  assert.ok(await claimSend(active, "auto", true));
  assert.equal(await claimSend(active, "auto", true), undefined);
  const { rows } = await client.query("SELECT status, form_data FROM applications WHERE id = ANY($1) ORDER BY id",
    [[picked, disabled, cancelled, active]]);
  assert.equal(rows[0].form_data.approval.via, "choice");
  assert.equal(rows[1].status, "ready_for_review");
  assert.equal(rows[1].form_data.approval, undefined);
  assert.equal(rows[3].form_data.approval.via, "auto");
  assert.ok(rows.every(row => !row.form_data.sendAt && !row.form_data.sendVia));
});

// The one switch "Send finished applications for me"
test("automatic sending: off sends and reserves nothing; on keeps to 10 a day", { skip }, async () => {
  const { autoSubmitReady, sendDue } = await import("../src/services/applicationActions.js");
  const { workdayAutoSubmit } = await import("../src/api/workday.js");
  const setSwitch = (on: boolean) => client.query(`INSERT INTO settings (name, value) VALUES ('app', $1::jsonb)
    ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify({ autoSend: on })]);
  const back = await useExampleProfile();
  try {
    const ids: number[] = [];
    for (let i = 0; i < 12; i++) {
      const app = await addApplication(await addJob("Switch", `Intern ${i}`, []), "Switch", `Intern ${i}`, "ready_for_review");
      await client.query("UPDATE applications SET application_url = $2, form_data = $3::jsonb WHERE id = $1",
        [app.id, `https://boards.greenhouse.io/switch/jobs/${9000 + i}`, i === 0 ? '{"chosen": true}' : "{}"]);
      ids.push(Number(app.id));
    }
    const job = await addJob("Switchday", "Intern", []);
    const workday = "https://switch.wd1.myworkdayjobs.com/careers/job/Chicago/Intern_JR777";
    const wd = await addApplication(job, "Switchday", "Intern", "manual_review");
    await client.query("UPDATE applications SET application_url = $2 WHERE id = $1", [wd.id, workday]);
    await client.query("UPDATE jobs SET application_url = $2 WHERE id = $1", [job, workday]);
    await client.query("INSERT INTO job_choices (job_id, choice, company_name, title) VALUES ($1, 'apply', 'Switchday', 'Intern')", [job]);
    const waiting = async () => (await client.query(
      "SELECT form_data->>'sendVia' AS via, count(*)::int AS n FROM applications WHERE id = ANY($1) AND form_data ? 'sendAt' GROUP BY 1 ORDER BY 1", [ids])).rows;

    await setSwitch(false);
    assert.deepEqual(await autoSubmitReady(ids), []);
    assert.deepEqual(await waiting(), [], "Apply doesn't send either");
    assert.equal((await workdayAutoSubmit(workday)).allowed, false);
    assert.equal((await client.query("SELECT form_data ? 'workdaySend' AS used FROM applications WHERE id = $1", [wd.id])).rows[0].used, false);

    await setSwitch(true);
    assert.equal((await autoSubmitReady(ids)).length, 11);
    assert.deepEqual(await waiting(), [{ via: "auto", n: 10 }, { via: "choice", n: 1 }]);
    assert.deepEqual(await workdayAutoSubmit(workday, true), { allowed: true, reason: null, via: "choice" });

    // Switched off with sends already due: they wait, unsent
    await client.query("UPDATE applications SET form_data = form_data || '{\"sendAt\": \"2020-01-01T00:00:00Z\"}' WHERE id = ANY($1)", [ids.slice(0, 11)]);
    await setSwitch(false);
    await sendDue();
    assert.deepEqual(await waiting(), [{ via: "auto", n: 10 }, { via: "choice", n: 1 }]);
    const { rows } = await client.query("SELECT DISTINCT status FROM applications WHERE id = ANY($1)", [ids]);
    assert.deepEqual(rows, [{ status: "ready_for_review" }]);
  } finally {
    back();
    await client.query("DELETE FROM settings WHERE name = 'app'");
    await client.query("UPDATE applications SET status = 'job_closed' WHERE company_name LIKE 'Switch%'");
  }
});

test("Workday tabs share the last slot and confirmation counts only once", { skip }, async () => {
  const { reserveWorkdaySend } = await import("../src/api/workday.js");
  const ids: number[] = [];
  for (let i = 0; i < 3; i++) {
    const job = await addJob("Workday", "Intern", []);
    const { id } = await addApplication(job, "Workday", "Intern", "manual_review");
    await client.query("UPDATE applications SET application_url = $2 WHERE id = $1",
      [id, `https://example.myworkdayjobs.com/job/Intern_JR${i}`]);
    ids.push(Number(id));
    assert.ok((await reserveWorkdaySend(Number(id), "auto", 1, true)).allowed);
  }
  const results = await Promise.all(ids.map(id => reserveWorkdaySend(id, "auto", 1)));
  assert.equal(results.filter(r => r.allowed).length, 1);
  const winner = ids[results.findIndex(r => r.allowed)]!;
  const [manual, next] = ids.filter(id => id !== winner);
  assert.equal((await reserveWorkdaySend(winner, "auto", 2)).allowed, false);
  assert.ok((await reserveWorkdaySend(manual!, "choice", 1)).allowed);
  await client.query(`UPDATE applications SET status = 'submitted', submitted_at = NOW(),
    form_data = jsonb_set(form_data, '{approval,via}', '"auto"') WHERE id = $1`, [winner]);
  assert.equal((await reserveWorkdaySend(next!, "auto", 1)).allowed, false);
  assert.ok((await reserveWorkdaySend(next!, "auto", 2)).allowed);
});

// Handshake and other sites the app doesn't know: "I submitted this"
// keeps the company and title the extension read from the page, so the
// company's emails can be matched to it
test("a job applied to elsewhere keeps the company and title from its page", { skip }, async () => {
  const { markTabSubmitted } = await import("../src/database/manualApplications.js");
  const url = "https://app.joinhandshake.com/stu/jobs/9876543";
  const result = await markTabSubmitted(url, {}, { company: "Acme Robotics", title: "Software Engineer Intern" });
  assert.match(result.result, /Acme Robotics — Software Engineer Intern: recorded/);
  const row = (await client.query(`SELECT company_name, title, via FROM submissions WHERE application_url = $1`, [url])).rows[0];
  assert.deepEqual(row, { company_name: "Acme Robotics", title: "Software Engineer Intern", via: "manual" });
  // Without page info: guessed from the link, as before
  const other = await markTabSubmitted("https://careers.example.com/jobs/42");
  assert.match(other.result, /Jobs: recorded/);
});
