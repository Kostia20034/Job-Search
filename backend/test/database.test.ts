// The database rules, in a real PostgreSQL: the tables from sql/, the
// permanent history of sent applications, job claiming by parallel
// workers, and which jobs may be picked (duplicates, filters, clearance).
//
// Runs only with TEST_DATABASE_URL pointing at a database whose name ends
// in "_test" (CI sets one up). It wipes that database first, so it refuses
// any other name and never touches the app's own database.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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

test("jobs that need a security clearance are never picked", { skip }, async () => {
  const cleared = await addJob("Initech", "Software Engineer Intern", [], { description: "Applicants must hold an active Secret security clearance." });
  const open = await addJob("Initech", "Platform Engineer Intern", [], { description: "Build internal tools in Go." });
  const ids = await eligibleIds();
  assert.ok(!ids.has(cleared));
  assert.ok(ids.has(open));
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
