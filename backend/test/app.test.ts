// Settings, modes, the assistant and updates
import { test } from "node:test";
import assert from "node:assert/strict";
import { validAction } from "../src/assistant/assistant.js";
import { modeOf, withMode, DEFAULT_SETTINGS } from "../src/settings.js";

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

test("modes", () => {
  assert.equal(modeOf(withMode(DEFAULT_SETTINGS, "autopilot")), "autopilot");
  const manual = withMode(DEFAULT_SETTINGS, "manual");
  assert.deepEqual([manual.dailyRun.pick, manual.autoSubmit.greenhouse, manual.autoSubmit.workday], ["you", false, false]);
  // Other settings are kept
  assert.equal(manual.dailyRun.time, DEFAULT_SETTINGS.dailyRun.time);
  assert.equal(modeOf(manual), "manual");
  // A switch changed by hand: custom (also the old Co-pilot switches)
  assert.equal(modeOf({ ...manual, autoSubmit: { ...manual.autoSubmit, greenhouse: true } }), "custom");
  assert.equal(modeOf({ ...manual, dailyRun: { ...manual.dailyRun, pick: "app" } }), "custom");
  assert.deepEqual(validAction({ type: "setting", name: "mode", value: "manual" }), { type: "setting", name: "mode", value: "manual" });
  assert.equal(validAction({ type: "setting", name: "mode", value: "yolo" }), null);
});

test("Autopilot never turns on Workday's Submit; Manual turns it off", async () => {
  const { DEFAULT_SETTINGS, withMode, modeOf } = await import("../src/settings.js");
  const off = withMode(DEFAULT_SETTINGS, "autopilot");
  assert.equal(off.autoSubmit.workday, false);
  assert.equal(modeOf(off), "autopilot");
  // The user's own switch is kept, and it is still Autopilot
  const on = withMode({ ...off, autoSubmit: { ...off.autoSubmit, workday: true } }, "autopilot");
  assert.equal(on.autoSubmit.workday, true);
  assert.equal(modeOf(on), "autopilot");
  assert.equal(withMode(on, "manual").autoSubmit.workday, false);
  assert.equal(modeOf({ ...withMode(on, "manual"), autoSubmit: { ...on.autoSubmit, greenhouse: false } }), "custom");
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

  assert.equal(progress(0, 1, false).running, false);
  routineStep("jobs");
  assert.equal(progress(0, 1, false).step, "jobs");
  routineStep(null);
  batchStarted();
  applicationStarted(1, "Acme");
  let p = progress(2, 1, false);
  assert.equal(p.step, "preparing");
  assert.deepEqual([p.preparing?.done, p.preparing?.left, p.preparing?.current], [0, 3, ["Acme"]]);
  assert.ok(p.preparing?.readyAt);
  assert.equal(progress(2, 1, true).preparing?.readyAt, null);
  applicationFinished(1);
  p = progress(0, 1, false);
  assert.deepEqual([p.preparing?.done, p.preparing?.left, p.preparing?.readyAt], [1, 0, null]);
  batchFinished();
  assert.equal(progress(0, 1, false).running, false);
});

// The phone note when a batch is ready: counts only
test("applications ready note", async () => {
  const { readyText } = await import("../src/auto_apply/applicationWorker.js");
  const s = (...statuses: string[]) => statuses.map(status => ({ status }));
  assert.equal(readyText(s("ready_for_review", "ready_for_review", "manual_review")), "2 ready to send. 1 needs you.");
  assert.equal(readyText(s("ready_for_review", "ready_for_review"), 2), "2 will be sent in 10 minutes (Cancel on Today).");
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
  assert.equal(progress(0, 1, false).step, "countdown");
  assert.ok(progress(0, 1, false).startsAt);
  assert.equal(decideCountdown(false), true);
  assert.equal(await cancelled, false);
  assert.equal(progress(0, 1, false).running, false);
  const started = countdownBeforeRun(60_000);
  decideCountdown(true);
  assert.equal(await started, true);
  assert.equal(await countdownBeforeRun(10), true);
});

// Sends side by side: each takes only a code from an email naming its company
test("Greenhouse code for one company", async () => {
  const { greenhouseCodeFor } = await import("../src/services/gmailCodes.js");
  const email = { text: "Copy and paste this security code: Ab12Cd34 into your application to Built Technologies.", html: "" };
  assert.equal(greenhouseCodeFor("Built Technologies").extract(email as any), "Ab12Cd34");
  assert.equal(greenhouseCodeFor("Amperesand").extract(email as any), null);
  // Real Greenhouse emails name the company only in the subject
  const { emailContent } = await import("../src/services/gmailCodes.js");
  const real = emailContent({
    mimeType: "text/plain",
    headers: [{ name: "Subject", value: "Security code for your application to Figure" }],
    body: { data: Buffer.from("Copy and paste this code into the security code field on your application: Zx98Yw76 After you enter the code, resubmit your application.").toString("base64url") }
  });
  assert.equal(greenhouseCodeFor("Figure").extract(real), "Zx98Yw76");
  assert.equal(greenhouseCodeFor("Impiricus").extract(real), null);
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
