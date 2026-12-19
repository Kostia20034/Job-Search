// Settings, modes, the assistant and updates
import { test } from "node:test";
import assert from "node:assert/strict";
import { validAction } from "../src/assistant/assistant.js";
import { autoSendFrom, validSettings, DEFAULT_SETTINGS } from "../src/settings.js";

// The assistant may only propose listed actions with sane values
test("assistant actions", () => {
  assert.deepEqual(validAction({ type: "open", screen: "settings" }), { type: "open", screen: "settings" });
  assert.deepEqual(validAction({ type: "setting", name: "dailyTime", value: "07:30" }), { type: "setting", name: "dailyTime", value: "07:30" });
  assert.deepEqual(validAction({ type: "setting", name: "dailyCount", value: "12" }), { type: "setting", name: "dailyCount", value: 12 });
  assert.equal(validAction({ type: "setting", name: "dailyCount", value: 500 }), null);
  assert.equal(validAction({ type: "setting", name: "dailyTime", value: "25:00" }), null);
  assert.equal(validAction({ type: "setting", name: "workAuthorization", value: true }), null);
  assert.equal(validAction({ type: "submit", id: 5 }), null);
  assert.equal(validAction({ type: "run", what: "delete" }), null);
  assert.equal(validAction({ type: "link", url: "https://evil.example.com/keys" }), null);
  assert.equal(validAction({ type: "link", url: "http://console.groq.com/keys" }), null);
  assert.ok(validAction({ type: "link", url: "https://console.groq.com/keys" }));
});

// One sending switch replaced modes, a switch per platform, test mode
// and pause: an update never starts sending what was not allowed
test("automatic sending after an update", () => {
  const on = { greenhouse: true, workday: true, dailyCap: 10, testMode: false };
  const old = (autoSubmit: object, pick = "app", paused = false) => autoSendFrom({ dailyRun: { pick }, autoSubmit }, {}, paused);
  assert.equal(old(on), true);
  assert.equal(old({ ...on, workday: false }), false);
  assert.equal(old({ ...on, greenhouse: false }), false);
  assert.equal(old({ ...on, testMode: true }), false);
  assert.equal(old(on, "you"), false);
  assert.equal(old(on, "app", true), false);
  // Never changed in the app: profile.json's old values; a new copy is off
  assert.equal(autoSendFrom({}, { autoSubmit: on }, false), true);
  assert.equal(autoSendFrom({}, { autoSubmit: on, dailyRun: { pick: "you" } }, false), false);
  assert.equal(autoSendFrom({}, {}, false), false);
  // The new switch wins once it is saved
  assert.equal(autoSendFrom({ autoSend: false, autoSubmit: on }, {}, false), false);
  assert.equal(autoSendFrom({ autoSend: true }, {}, true), true);
});

test("the sending switch is saved, and only as on or off", () => {
  assert.equal(DEFAULT_SETTINGS.autoSend, false);
  assert.equal(validSettings({ autoSend: true }, DEFAULT_SETTINGS).autoSend, true);
  assert.equal(validSettings({ autoSend: "yes" }, DEFAULT_SETTINGS).autoSend, false);
  assert.deepEqual(validAction({ type: "setting", name: "autoSend", value: true }), { type: "setting", name: "autoSend", value: true });
  assert.equal(validAction({ type: "setting", name: "autoSend", value: "on" }), null);
  assert.equal(validAction({ type: "setting", name: "mode", value: "manual" }), null);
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
  const mine = ["backend/.env", "backend/profile.json", "backend/answers.json", "backend/resume.txt", "backend/backups/db.sql", "ui/node_modules/x.js"];
  for (const f of mine) { await writeFile(join(to, f), "MINE"); await writeFile(join(from, f), "NEW"); }
  await writeFile(join(from, "backend/src/main.ts"), "NEW CODE");
  await copyOver(from, to);
  for (const f of mine) assert.equal(await readFile(join(to, f), "utf8"), "MINE", f);
  assert.equal(await readFile(join(to, "backend/src/main.ts"), "utf8"), "NEW CODE");
});

// Applications table: a click on a column sorts, the next one reverses
test("sorting applications", async () => {
  const { sortApplications, nextSort } = await import("../../ui/src/sortApplications.js");
  const row = (company: string, status: string, outcome: string | null, day: number) =>
    ({ company, title: "Intern", platform: "workday", status, outcome, updatedAt: `2026-12-${String(day).padStart(2, "0")}T10:00:00Z` });
  const rows = [row("beta", "submitted", "rejected", 1), row("Acme", "manual_review", null, 2), row("Core", "submitted", "interview", 3), row("Dune", "submitted", "applied", 4)];
  const names = (key: Parameters<typeof nextSort>[1], reverse = false) => sortApplications(rows, { key, reverse }).map(r => r.company);
  assert.deepEqual(names("updated"), ["Dune", "Core", "Acme", "beta"]);
  assert.deepEqual(names("updated", true), ["beta", "Acme", "Core", "Dune"]);
  assert.deepEqual(names("company"), ["Acme", "beta", "Core", "Dune"]);
  assert.deepEqual(names("status"), ["Acme", "Dune", "Core", "beta"]);
  // No reply yet goes last
  assert.deepEqual(names("reply"), ["Core", "beta", "Dune", "Acme"]);
  assert.deepEqual(rows.map(r => r.company), ["beta", "Acme", "Core", "Dune"], "the list itself is not changed");
  assert.deepEqual(nextSort({ key: "status", reverse: false }, "status"), { key: "status", reverse: true });
  assert.deepEqual(nextSort({ key: "status", reverse: true }, "reply"), { key: "reply", reverse: false });
});

// Today's "ready in about N min": running ones finish first, waiting
// ones take the first free slot
test("time until applications are ready", async () => {
  const { remainingMs, progress, batchStarted, applicationStarted, applicationFinished, batchFinished, routineStep } = await import("../src/services/runProgress.js");
  const min = 60_000;
  assert.equal(remainingMs([], 3, 1, 2 * min), 6 * min);
  assert.equal(remainingMs([30_000], 2, 1, 2 * min), 5.5 * min);
  assert.equal(remainingMs([], 4, 2, 2 * min), 4 * min);
  // Running longer than usual: still a few seconds, never negative
  assert.equal(remainingMs([5 * min], 0, 1, 2 * min), 10_000);

  assert.equal(progress(0, 1).running, false);
  routineStep("jobs");
  assert.equal(progress(0, 1).step, "jobs");
  routineStep(null);
  batchStarted();
  applicationStarted(1, "Acme");
  let p = progress(2, 1);
  assert.equal(p.step, "preparing");
  assert.deepEqual([p.preparing?.done, p.preparing?.left, p.preparing?.current], [0, 3, ["Acme"]]);
  assert.ok(p.preparing?.readyAt);
  applicationFinished(1);
  p = progress(0, 1);
  assert.deepEqual([p.preparing?.done, p.preparing?.left, p.preparing?.readyAt], [1, 0, null]);
  batchFinished();
  assert.equal(progress(0, 1).running, false);
});

// The phone note when a batch is ready: counts only
test("applications ready note", async () => {
  const { readyText } = await import("../src/auto_apply/applicationWorker.js");
  const s = (...statuses: string[]) => statuses.map(status => ({ status }));
  assert.equal(readyText(s("ready_for_review", "ready_for_review", "manual_review")), "2 ready to send. 1 needs you.");
  assert.equal(readyText(s("ready_for_review", "ready_for_review"), 2), "2 will be sent in a minute (Cancel on Today).");
  assert.equal(readyText(s("failed", "job_closed")), "1 didn't work (Try again in Applications). 1 closed or not for you.");
});

// A Greenhouse job page that redirects to the company's own site is
// prepared from Greenhouse's embedded form (GitHub issue #1: Relay)
test("Greenhouse embedded form address", async () => {
  const { greenhouseEmbedUrl } = await import("../src/auto_apply/platforms.js");
  assert.equal(greenhouseEmbedUrl("https://job-boards.greenhouse.io/relaypro/jobs/7968124"), "https://job-boards.greenhouse.io/embed/job_app?for=relaypro&token=7968124");
  assert.equal(greenhouseEmbedUrl("https://boards.eu.greenhouse.io/acme-co/jobs/42?gh_src=x"), "https://job-boards.eu.greenhouse.io/embed/job_app?for=acme-co&token=42");
  assert.equal(greenhouseEmbedUrl("https://jobs.lever.co/acme/123"), null);
});

// The scheduled morning routine waits a minute: Start now or Cancel
test("morning routine countdown", async () => {
  const { countdownBeforeRun, decideCountdown, progress } = await import("../src/services/runProgress.js");
  assert.equal(decideCountdown(true), false);
  const cancelled = countdownBeforeRun(60_000);
  assert.equal(progress(0, 1).step, "countdown");
  assert.ok(progress(0, 1).startsAt);
  assert.equal(decideCountdown(false), true);
  assert.equal(await cancelled, false);
  assert.equal(progress(0, 1).running, false);
  const started = countdownBeforeRun(60_000);
  decideCountdown(true);
  assert.equal(await started, true);
  assert.equal(await countdownBeforeRun(10), true);
});

// The extension's Greenhouse form is found from its own address, also
// as a frame on the company's site
test("Greenhouse form addresses", async () => {
  const { greenhouseJob } = await import("../src/api/greenhouseExtension.js");
  assert.deepEqual(greenhouseJob("https://job-boards.greenhouse.io/embed/job_app?for=relaypro&token=7968124"), { board: "relaypro", job: "7968124" });
  assert.deepEqual(greenhouseJob("https://job-boards.greenhouse.io/PMG/jobs/8587038002/confirmation"), { board: "pmg", job: "8587038002" });
  assert.deepEqual(greenhouseJob("https://boards.eu.greenhouse.io/acme/jobs/42?gh_src=x"), { board: "acme", job: "42" });
  assert.equal(greenhouseJob("https://relaypro.com/careers/?gh_jid=7968124"), null);
  assert.equal(greenhouseJob("https://evil.example/embed/job_app?for=a&token=1"), null);
});

// Application pages without a job in their address (SuccessFactors
// "portalcareer?_s.crb=<session>", Handshake "?jobId=") are saved under
// the job the app opened in that tab, else under the tab's own id
test("company page address without a job in it", async () => {
  const { pageUrl } = await import("../src/api/pageApplications.js");
  const sf = "https://career4.successfactors.com/portalcareer?_s.crb=1A2XiazDCccPfigiNBEJDc0nWnP4uaNI02O51QXwXzo%253d";
  assert.equal(pageUrl(sf, { jobUrl: "https://jobs.bombardier.com/job/Wichita-Software-Intern/123/", tabKey: "abcdef1234567890" }),
    "https://jobs.bombardier.com/job/Wichita-Software-Intern/123/");
  assert.equal(pageUrl(sf, { jobUrl: sf, tabKey: "abcdef1234567890" }), "https://career4.successfactors.com/~tab/abcdef1234567890");
  assert.equal(pageUrl(sf, {}), sf);
  // A Workday or Greenhouse job is not a company page
  assert.equal(pageUrl(sf, { jobUrl: "https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Intern_R1", tabKey: "abcdef1234567890" }),
    "https://career4.successfactors.com/~tab/abcdef1234567890");
  // An address that names the job is kept
  assert.equal(pageUrl("https://careers.acme.com/jobs/123/apply", { jobUrl: "https://careers.acme.com/jobs/999" }), "https://careers.acme.com/jobs/123/apply");
  assert.equal(pageUrl(sf, { tabKey: "bad key!" }), sf);
});

// Greenhouse sends never overlap, so each security code email belongs to
// the one send that is waiting; a failed send does not block the next
test("Greenhouse sends go one at a time", async () => {
  const { oneAtATime } = await import("../src/services/applicationActions.js");
  let running = 0, most = 0;
  const order: number[] = [];
  const send = (n: number, fail = false) => oneAtATime(async () => {
    running++; most = Math.max(most, running);
    await new Promise(r => setTimeout(r, 20));
    order.push(n); running--;
    if (fail) throw new Error("failed");
    return n;
  });
  const results = await Promise.allSettled([send(1), send(2, true), send(3)]);
  assert.equal(most, 1);
  assert.deepEqual(order, [1, 2, 3]);
  assert.equal(results[2]!.status, "fulfilled");
});

test("a saved form is read back for the replay: nesting, shadow roots, hidden parts", async () => {
  const { parseForm } = await import("../src/replayForms.js");
  const { url, body } = parseForm([
    "https://jobs.example.com/apply", "", "Fields the app sees:", "Name (text)", "",
    "<body>", " <x-field label=\"Say \"hi\" > now\" required=\"\">", "  #shadow", "   <input id=\"a\">", "  \"Your name\"", " <div> (not visible)", "  \"gone\""
  ].join("\n"));
  assert.equal(url, "https://jobs.example.com/apply");
  const [field, hidden] = body.children as Exclude<typeof body.children[number], string>[];
  assert.deepEqual(field!.attrs, [["label", 'Say "hi" > now'], ["required", ""]]);
  assert.deepEqual((field!.shadow!.children[0] as typeof body).attrs, [["id", "a"]]);
  assert.deepEqual(field!.children, ["Your name"]);
  assert.deepEqual([hidden!.tag, hidden!.hidden, hidden!.children], ["div", true, ["gone"]]);
});

test("an improvement round may change only the form filler and its tests", async () => {
  const { mayChange } = await import("../src/improveForms.js");
  for (const file of ["extension/common.js", "extension/page-fill.js", "backend/test/extension.test.mjs"]) assert.equal(mayChange(file), true, file);
  for (const file of ["extension/background.js", "extension/workday-fill.js", "extension/manifest.json", "backend/src/main.ts", "backend/package.json", "backend/test/../src/main.ts", ".github/workflows/ci.yml"]) assert.equal(mayChange(file), false, file);
});

test("an improvement round gets none of the keys in .env", async () => {
  const { cleanEnv } = await import("../src/improveForms.js");
  const env = cleanEnv("# keys\nGROQ_API_KEY=abc\nexport EXTENSION_TOKEN = x\n", { PATH: "p", groq_api_key: "abc", EXTENSION_TOKEN: "x", DATABASE_URL: "real", TEST_DATABASE_URL: "real" });
  assert.deepEqual(env, { PATH: "p", DATABASE_URL: "postgres://nobody@127.0.0.1:1/none" });
});
