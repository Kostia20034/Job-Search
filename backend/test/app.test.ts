/*
 * Automatic checks: the helper, updates and other app functions
 *
 * In plain words: makes sure, for example, that the chat helper can't send applications and that
 * an update never overwrites personal files.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { validAction } from "../src/assistant/assistant.js";

// The assistant may only propose listed actions with sane values
test("assistant actions", () => {
  assert.deepEqual(validAction({ type: "open", screen: "settings" }), { type: "open", screen: "settings" });
  assert.equal(validAction({ type: "setting", name: "dailyTime", value: "07:30" }), null);
  assert.equal(validAction({ type: "open", screen: "forms" }), null);
  assert.equal(validAction({ type: "setting", name: "workAuthorization", value: true }), null);
  assert.equal(validAction({ type: "submit", id: 5 }), null);
  assert.equal(validAction({ type: "run", what: "delete" }), null);
  assert.equal(validAction({ type: "link", url: "https://evil.example.com/keys" }), null);
  assert.equal(validAction({ type: "link", url: "http://console.groq.com/keys" }), null);
  assert.ok(validAction({ type: "link", url: "https://console.groq.com/keys" }));
});

// The helper has no settings to change: only screens, links and the
// buttons it may offer
test("the helper can't change settings or send", () => {
  assert.equal(validAction({ type: "setting", name: "autoSend", value: true }), null);
  assert.equal(validAction({ type: "run", what: "send" }), null);
  assert.deepEqual(validAction({ type: "run", what: "jobs" }), { type: "run", what: "jobs" });
});

test("Update never overwrites personal files", async () => {
  const { copyOver } = await import("../src/services/appUpdate.js");
  const { mkdtemp, mkdir, writeFile, readFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const from = await mkdtemp(join(tmpdir(), "upd-from-"));
  const to = await mkdtemp(join(tmpdir(), "upd-to-"));
  for (const dir of ["backend/src", "backend/backups", "ui/node_modules"]) {
    await mkdir(join(from, dir), { recursive: true });
    await mkdir(join(to, dir), { recursive: true });
  }
  const mine = [
    "backend/.env",
    "backend/profile.json",
    "backend/answers.json",
    "backend/resume.txt",
    "backend/backups/db.sql",
    "ui/node_modules/x.js"
  ];
  for (const f of mine) {
    await writeFile(join(to, f), "MINE");
    await writeFile(join(from, f), "NEW");
  }
  await writeFile(join(from, "backend/src/main.ts"), "NEW CODE");
  await copyOver(from, to);
  for (const f of mine) assert.equal(await readFile(join(to, f), "utf8"), "MINE", f);
  assert.equal(await readFile(join(to, "backend/src/main.ts"), "utf8"), "NEW CODE");
});

// Applications table: a click on a column sorts, the next one reverses
test("sorting applications", async () => {
  const { sortApplications, nextSort } = await import("../../ui/src/sortApplications.js");
  const row = (company: string, status: string, outcome: string | null, day: number) => ({
    company,
    title: "Intern",
    platform: "workday",
    status,
    outcome,
    updatedAt: `2026-12-${String(day).padStart(2, "0")}T10:00:00Z`
  });
  const rows = [
    row("beta", "submitted", "rejected", 1),
    row("Acme", "manual_review", null, 2),
    row("Core", "submitted", "interview", 3),
    row("Dune", "submitted", "applied", 4)
  ];
  const names = (key: Parameters<typeof nextSort>[1], reverse = false) =>
    sortApplications(rows, { key, reverse }).map(r => r.company);
  assert.deepEqual(names("updated"), ["Dune", "Core", "Acme", "beta"]);
  assert.deepEqual(names("updated", true), ["beta", "Acme", "Core", "Dune"]);
  assert.deepEqual(names("company"), ["Acme", "beta", "Core", "Dune"]);
  assert.deepEqual(names("status"), ["Acme", "Dune", "Core", "beta"]);
  // No reply yet goes last
  assert.deepEqual(names("reply"), ["Core", "beta", "Dune", "Acme"]);
  assert.deepEqual(
    rows.map(r => r.company),
    ["beta", "Acme", "Core", "Dune"],
    "the list itself is not changed"
  );
  assert.deepEqual(nextSort({ key: "status", reverse: false }, "status"), { key: "status", reverse: true });
  assert.deepEqual(nextSort({ key: "status", reverse: true }, "reply"), { key: "reply", reverse: false });
});

// Sorted by date, Applications is cut into one section per day; the day an
// application was sent counts, not its last change (a reply later)
test("applications by day", async () => {
  const { sortApplications, byDay } = await import("../../ui/src/sortApplications.js");
  const at = (day: number, hour = 10) => new Date(2026, 11, day, hour).toISOString();
  const row = (company: string, sent: string | null, updated: string) => ({
    company,
    title: "Intern",
    platform: "site",
    status: sent ? "submitted" : "manual_review",
    outcome: null,
    submittedAt: sent,
    updatedAt: updated
  });
  const rows = sortApplications(
    [
      row("Old", at(15), at(21, 9)),
      row("Acme", at(21, 8), at(21, 8)),
      row("Beta", at(21, 9), at(21, 9)),
      row("Core", at(20), at(20)),
      row("Draft", null, at(20, 12)),
      row("Last year", new Date(2025, 11, 30).toISOString(), at(1))
    ],
    { key: "updated", reverse: false }
  );
  const days = byDay(rows, new Date(2026, 11, 21, 18)).map(g => [g.day, g.rows.map(r => r.company)]);
  assert.deepEqual(days, [
    ["Today", ["Beta", "Acme"]],
    ["Yesterday", ["Draft", "Core"]],
    ["Tue, Dec 15", ["Old"]],
    ["Tue, Dec 30, 2025", ["Last year"]]
  ]);
});

// Today's progress card: the routine's step, nothing when idle
test("morning routine progress", async () => {
  const { progress, routineStep } = await import("../src/services/runProgress.js");
  assert.equal(progress().running, false);
  routineStep("jobs");
  assert.equal(progress().step, "jobs");
  assert.ok(progress().since);
  routineStep(null);
  assert.equal(progress().running, false);
});

// Greenhouse and Lever links are known by their host only
test("platform of a job link", async () => {
  const { platformFor, leverApplyUrl } = await import("../src/auto_apply/platforms.js");
  assert.equal(platformFor("https://job-boards.greenhouse.io/relaypro/jobs/7968124")?.name, "greenhouse");
  assert.equal(platformFor("https://jobs.lever.co/acme/123")?.name, "lever");
  assert.equal(platformFor("http://jobs.lever.co/acme/123"), null);
  assert.equal(platformFor("https://careers.acme.com/jobs/1"), null);
  assert.equal(platformFor("not a link"), null);
  assert.equal(
    leverApplyUrl("https://jobs.lever.co/acme/0b7c2a8e-1d3f-4b5a-9c6d-7e8f9a0b1c2d"),
    "https://jobs.lever.co/acme/0b7c2a8e-1d3f-4b5a-9c6d-7e8f9a0b1c2d/apply"
  );
  assert.equal(
    leverApplyUrl("https://jobs.lever.co/acme/0b7c2a8e-1d3f-4b5a-9c6d-7e8f9a0b1c2d/apply"),
    "https://jobs.lever.co/acme/0b7c2a8e-1d3f-4b5a-9c6d-7e8f9a0b1c2d/apply"
  );
});

// Jobs are checked every 2 hours, and right away when never checked
test("job checks every 2 hours", async () => {
  const { jobCheckDue } = await import("../src/services/jobChecks.js");
  const now = Date.parse("2026-12-21T12:00:00Z");
  assert.equal(jobCheckDue(null, now), true);
  assert.equal(jobCheckDue("2026-12-21T10:30:00Z", now), false);
  assert.equal(jobCheckDue("2026-12-21T10:00:00Z", now), true);
});

// The extension's Greenhouse form is found from its own address, also
// as a frame on the company's site
test("Greenhouse form addresses", async () => {
  const { greenhouseJob } = await import("../src/api/greenhouseExtension.js");
  assert.deepEqual(
    greenhouseJob("https://job-boards.greenhouse.io/embed/job_app?for=relaypro&token=7968124"),
    { board: "relaypro", job: "7968124" }
  );
  assert.deepEqual(greenhouseJob("https://job-boards.greenhouse.io/PMG/jobs/8587038002/confirmation"), {
    board: "pmg",
    job: "8587038002"
  });
  assert.deepEqual(greenhouseJob("https://boards.eu.greenhouse.io/acme/jobs/42?gh_src=x"), {
    board: "acme",
    job: "42"
  });
  assert.equal(greenhouseJob("https://relaypro.com/careers/?gh_jid=7968124"), null);
  assert.equal(greenhouseJob("https://evil.example/embed/job_app?for=a&token=1"), null);
});

// Application pages without a job in their address (SuccessFactors
// "portalcareer?_s.crb=<session>", Handshake "?jobId=") are saved under
// the job the app opened in that tab, else under the tab's own id
test("company page address without a job in it", async () => {
  const { pageUrl } = await import("../src/api/pageApplications.js");
  const sf =
    "https://career4.successfactors.com/portalcareer?_s.crb=1A2XiazDCccPfigiNBEJDc0nWnP4uaNI02O51QXwXzo%253d";
  assert.equal(
    pageUrl(sf, {
      jobUrl: "https://jobs.bombardier.com/job/Wichita-Software-Intern/123/",
      tabKey: "abcdef1234567890"
    }),
    "https://jobs.bombardier.com/job/Wichita-Software-Intern/123/"
  );
  assert.equal(
    pageUrl(sf, { jobUrl: sf, tabKey: "abcdef1234567890" }),
    "https://career4.successfactors.com/~tab/abcdef1234567890"
  );
  assert.equal(pageUrl(sf, {}), sf);
  // A Workday or Greenhouse job is not a company page
  assert.equal(
    pageUrl(sf, {
      jobUrl: "https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Intern_R1",
      tabKey: "abcdef1234567890"
    }),
    "https://career4.successfactors.com/~tab/abcdef1234567890"
  );
  // An address that names the job is kept
  assert.equal(
    pageUrl("https://careers.acme.com/jobs/123/apply", { jobUrl: "https://careers.acme.com/jobs/999" }),
    "https://careers.acme.com/jobs/123/apply"
  );
  assert.equal(pageUrl(sf, { tabKey: "bad key!" }), sf);
});

test("a saved form is read back for the replay: nesting, shadow roots, hidden parts", async () => {
  const { parseForm } = await import("../src/replayForms.js");
  const { url, body } = parseForm(
    [
      "https://jobs.example.com/apply",
      "",
      "Fields the app sees:",
      "Name (text)",
      "",
      "<body>",
      ' <x-field label="Say "hi" > now" required="">',
      "  #shadow",
      '   <input id="a">',
      '  "Your name"',
      " <div> (not visible)",
      '  "gone"'
    ].join("\n")
  );
  assert.equal(url, "https://jobs.example.com/apply");
  const [field, hidden] = body.children as Exclude<(typeof body.children)[number], string>[];
  assert.deepEqual(field!.attrs, [
    ["label", 'Say "hi" > now'],
    ["required", ""]
  ]);
  assert.deepEqual((field!.shadow!.children[0] as typeof body).attrs, [["id", "a"]]);
  assert.deepEqual(field!.children, ["Your name"]);
  assert.deepEqual([hidden!.tag, hidden!.hidden, hidden!.children], ["div", true, ["gone"]]);
});

test("an improvement round may change only the form filler and its tests", async () => {
  const { mayChange } = await import("../src/improveForms.js");
  for (const file of ["extension/common.js", "extension/page-fill.js", "backend/test/extension.test.mjs"])
    assert.equal(mayChange(file), true, file);
  for (const file of [
    "extension/background.js",
    "extension/workday-fill.js",
    "extension/manifest.json",
    "backend/src/main.ts",
    "backend/package.json",
    "backend/test/../src/main.ts",
    ".github/workflows/ci.yml"
  ])
    assert.equal(mayChange(file), false, file);
});

test("an improvement round gets none of the keys in .env", async () => {
  const { cleanEnv } = await import("../src/improveForms.js");
  const env = cleanEnv("# keys\nGROQ_API_KEY=abc\nexport EXTENSION_TOKEN = x\n", {
    PATH: "p",
    groq_api_key: "abc",
    EXTENSION_TOKEN: "x",
    DATABASE_URL: "real",
    TEST_DATABASE_URL: "real"
  });
  assert.deepEqual(env, { PATH: "p", DATABASE_URL: "postgres://nobody@127.0.0.1:1/none" });
});
