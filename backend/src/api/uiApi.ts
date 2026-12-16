import { fileURLToPath } from "node:url";
import http from "node:http";
import { chat } from "../assistant/assistant.js";
import { keyStatus, saveKeys } from "./keysApi.js";
import { recordApplied, deleteManual, markTabSubmitted } from "../database/manualApplications.js";
import { updateStatus, startUpdate } from "../services/appUpdate.js";
import { phoneStatus, enablePhone } from "../services/phoneAccess.js";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { pool } from "../database/connection.js";
import { loadProfile } from "../auto_apply/profile.js";
import { validSettings, saveSettings, modeOf, withMode, MODES, type AppSettings, type Mode } from "../settings.js";
import { loadLearning, forgetLesson, recordChoice } from "../filters/learning.js";
import { queueChosenJob } from "../database/applicationRepository.js";
import { todayJobs, savedJobs, restoreJob, jobDetails } from "./todayJobs.js";
import { fillStats } from "../database/fillScore.js";
import { cancelSend, sendsWaiting } from "../database/sendQueue.js";
import { isPaused, setPaused } from "../services/pause.js";
import { sentDetails } from "./sentDetails.js";
import { skillTrends } from "./skillTrends.js";
import { currentAccount, switchAccount } from "../services/demoAccountRunner.js";
import { isDemoAccount } from "../config/account.js";
import { gmailStatus, startGmailConnect, disconnectGmail } from "../services/gmailConnect.js";
import { pendingCodes, giveCode } from "../services/codeRequests.js";
import { setManualReply, MANUAL_OUTCOMES, type ManualOutcome } from "../database/manualReplies.js";
import { getProfile, updateProfile, replaceResume, getAnswers, forgetAnswer } from "./profileApi.js";
import { loadJobFilters, saveJobFilters } from "../filters/jobFilters.js";
import { ELIGIBLE_JOB_SQL } from "../filters/eligibility.js";
import { progress } from "../services/runProgress.js";
import { openIssues } from "../services/githubIssues.js";
import { maxParallel } from "../auto_apply/applicationWorker.js";
import { listNotifications, pushPublicKey, addPushSubscription, removePushSubscription } from "../services/notify.js";

// API for the web UI (ui/, served from this same local server). Every
// route needs the same token as the extension. Actions that live in
// the bot process (daily run, reply check) are registered by the bot.

type Json = (res: http.ServerResponse, status: number, body: unknown) => void;

const actions: {
  daily?: () => Promise<void>;
  prepare?: () => void;
  countdown?: (go: boolean) => boolean;
  replies?: () => Promise<unknown>;
  restart?: () => Promise<{ ok: boolean; message: string }>;
  application?: (action: "review" | "submit" | "retry" | "not-sent" | "sent", id: number) => Promise<{ ok: boolean; message: string }>;
} = {};

let dailyRunning = false;

export function registerUiActions(next: typeof actions) {
  Object.assign(actions, next);
}

// The morning summary, kept for the Today screen
export type DailySummary = {
  at: string;
  jobsFound: number | null;
  applying: number;
  newApplying: number;
  greenhouse: number;
  lever: number;
  extensionJobs: number;
  replies: { company: string; outcome: string }[] | null;
};

export async function saveDailySummary(summary: DailySummary) {
  await pool.query(`
    INSERT INTO settings (name, value) VALUES ('last_daily', $1::jsonb)
    ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
  `, [JSON.stringify(summary)]).catch(error => console.error("Could not save the morning summary:", error.message));
}

const platformOf = (url: string) =>
  /greenhouse\.io/i.test(url) ? "greenhouse" : /lever\.co/i.test(url) ? "lever"
    : /myworkdayjobs\.com/i.test(url) ? "workday" : /ashbyhq\.com/i.test(url) ? "ashby" : "site";

async function today() {
  const settings = await currentSettings();
  const [summary, counts, replies, jobs] = await Promise.all([
    pool.query(`SELECT value FROM settings WHERE name = 'last_daily'`).then(r => r.rows[0]?.value ?? null).catch(() => null),
    pool.query(`
      SELECT count(*) FILTER (WHERE status IN ('queued', 'processing'))::int AS preparing,
             count(*) FILTER (WHERE status IN ('ready_for_review', 'approved'))::int AS ready,
             count(*) FILTER (WHERE status = 'manual_review')::int AS need_you,
             count(*) FILTER (WHERE status = 'submitted' AND submitted_at >= current_date)::int AS submitted_today,
             count(*) FILTER (WHERE status = 'submitted')::int AS submitted
      FROM applications`).then(r => r.rows[0]),
    // One line per application (or per company for jobs applied to
    // elsewhere) and answer: companies often send the same email twice
    pool.query(`
      SELECT * FROM (
        SELECT DISTINCT ON (COALESCE(s.id::text, lower(COALESCE(r.company_hint, r.sender_domain))), r.outcome)
               COALESCE(s.company_name, r.company_hint, r.sender_domain) AS company, s.title, r.outcome, r.received_at, r.deadline
        FROM email_replies r LEFT JOIN submissions s ON s.id = r.submission_id
        WHERE r.outcome IN ('rejected', 'next_step', 'interview', 'assessment', 'offer')
        ORDER BY COALESCE(s.id::text, lower(COALESCE(r.company_hint, r.sender_domain))), r.outcome, r.received_at DESC
      ) t ORDER BY received_at DESC LIMIT 10`).then(r => r.rows).catch(() => []),
    todayJobs(30, settings.dailyRun.pick === "you")
  ]);
  // Saved for later: shown in their own list; ones saved before
  // today come back at the top of the cards
  const [later, applied] = await Promise.all([savedJobs("later"), savedJobs("applied")]);
  const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
  const back = later.filter(j => new Date(j.savedAt) < startOfDay);
  return { summary, counts, replies, jobs: [...back, ...jobs], later, applied, mode: settings.mode, sending: await sendsWaiting(), paused: await isPaused(),
    testMode: settings.autoSubmit.testMode === true, demo: isDemoAccount(), issues: await openIssues() };
}

// A job the user does not want: never queued or shown again (and
// the app learns from it)
async function skipJob(jobId: number) {
  await recordChoice(jobId, "skip");
  const result = await pool.query(`
    INSERT INTO applications (job_id, company_name, title, application_url, status, last_error, form_data)
    SELECT id::text, company_name, title, application_url, 'job_closed', 'Skipped by the user', '{"skipped": true}'::jsonb
    FROM jobs WHERE id = $1
    ON CONFLICT DO NOTHING
  `, [jobId]);
  return { ok: result.rowCount === 1 };
}

// Apply on Today: the app learns from it; a Greenhouse or Lever job
// is prepared now (Workday and company sites open in the browser)
async function chooseJob(jobId: number) {
  await recordChoice(jobId, "apply");
  const applicationId = await queueChosenJob(jobId);
  if (applicationId) actions.prepare?.();
  return { ok: true, queued: applicationId !== null, applicationId };
}

// Where a chosen job's preparation is (the UI then opens Lever jobs
// for the extension to fill)
async function applicationStatus(id: number) {
  const row = (await pool.query(`SELECT status FROM applications WHERE id = $1`, [id])).rows[0];
  return { status: row?.status ?? null };
}

// The filters, how many jobs they let through, and how many open jobs
// each field has (for the Settings card)
async function jobFiltersView() {
  const [filters, matching, fields] = await Promise.all([
    loadJobFilters(),
    pool.query(`SELECT count(*)::int AS n FROM jobs j WHERE ${ELIGIBLE_JOB_SQL}`).then(r => r.rows[0].n as number),
    pool.query(`SELECT job_field(category) AS field, count(*)::int AS n FROM jobs WHERE active GROUP BY 1`)
      .then(r => Object.fromEntries(r.rows.map(x => [x.field, x.n])))
  ]);
  return { filters, matching, fields };
}

async function applications() {
  const result = await pool.query(`
    SELECT a.id, a.company_name, a.title, a.application_url, a.status, a.updated_at, a.submitted_at,
           a.form_data->'validation' AS validation, s.outcome, a.last_error,
           COALESCE(a.form_data->'submission' ? 'clickedAt', false) AS clicked,
           jsonb_typeof(a.form_data->'coverLetter') = 'object' AS has_letter
    FROM applications a
    LEFT JOIN submissions s ON s.application_url = a.application_url
    WHERE NOT COALESCE((a.form_data->>'skipped')::boolean, false)
    ORDER BY a.updated_at DESC
    LIMIT 300`);
  return result.rows.map(r => ({
    id: Number(r.id),
    company: r.company_name,
    title: r.title,
    url: r.application_url,
    platform: platformOf(r.application_url),
    status: r.status,
    outcome: r.outcome ?? null,
    filled: Number(r.validation?.filled ?? 0),
    required: Number(r.validation?.required ?? 0),
    updatedAt: r.updated_at,
    submittedAt: r.submitted_at,
    problem: r.status === "failed" ? String(r.last_error ?? "").slice(0, 200) : null,
    coverLetter: r.has_letter === true,
    // Buttons this application offers right now
    actions: [
      // Greenhouse: fill it in the user's own browser (the extension;
      // also on a company page that shows the form in a frame), or Review
      ...(platformOf(r.application_url) === "greenhouse" && ["ready_for_review", "manual_review", "approved"].includes(r.status) ? ["fill", "review"] : []),
      ...(platformOf(r.application_url) === "greenhouse" && ["ready_for_review", "approved"].includes(r.status) ? ["submit"] : []),
      ...(r.status === "failed" && !r.clicked ? ["retry"] : []),
      ...(r.status === "failed" && r.clicked ? ["not-sent"] : []),
      // Sent with the extension, but the thanks page was not seen
      ...(["manual_review", "ready_for_review", "approved"].includes(r.status) ? ["sent"] : [])
    ]
  }));
}

// The cover letter written for an application (shown before sending)
async function coverLetterText(id: number) {
  const result = await pool.query(`SELECT form_data->'coverLetter'->'paragraphs' AS paragraphs FROM applications WHERE id = $1`, [id]);
  const paragraphs = result.rows[0]?.paragraphs;
  return { paragraphs: Array.isArray(paragraphs) ? paragraphs.map(String) : [] };
}

async function stats() {
  const [days, outcomes, platforms, timing, elsewhere] = await Promise.all([
    // Sent per day, the last 60 days (or since the first one)
    pool.query(`
      SELECT to_char(d, 'YYYY-MM-DD') AS day, count(s.id)::int AS submitted
      FROM generate_series(
        GREATEST((SELECT min(submitted_at)::date FROM submissions), current_date - 59),
        current_date, interval '1 day') AS d
      LEFT JOIN submissions s ON s.submitted_at::date = d::date
      GROUP BY d ORDER BY d`).then(r => r.rows),
    pool.query(`SELECT outcome, count(*)::int AS count FROM submissions GROUP BY 1`).then(r => r.rows),
    pool.query(`
      SELECT platform, count(*)::int AS submitted,
             count(*) FILTER (WHERE outcome <> 'applied')::int AS answered,
             count(*) FILTER (WHERE outcome IN ('next_step', 'interview', 'assessment', 'offer'))::int AS positive
      FROM submissions GROUP BY 1 ORDER BY 2 DESC`).then(r => r.rows),
    // Days from sending to the company's first real answer
    pool.query(`
      SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY days)::numeric, 1)::float AS median_days, count(*)::int AS answered
      FROM (
        SELECT s.id, EXTRACT(EPOCH FROM min(r.received_at) - s.submitted_at) / 86400 AS days
        FROM submissions s JOIN email_replies r ON r.submission_id = s.id
        WHERE r.outcome IN ('rejected', 'next_step', 'interview', 'assessment', 'offer')
        GROUP BY s.id, s.submitted_at
      ) t`).then(r => r.rows[0]).catch(() => ({ median_days: null, answered: 0 })),
    // Interviews, tests and offers for jobs applied to outside the app
    // (no submission to match): counted once per company
    pool.query(`
      SELECT count(DISTINCT lower(COALESCE(company_hint, sender_domain)))::int AS positive
      FROM email_replies
      WHERE submission_id IS NULL AND outcome IN ('next_step', 'interview', 'assessment', 'offer')`).then(r => r.rows[0].positive).catch(() => 0)
  ]);
  return { days, outcomes, platforms, timing, elsewhere, fill: await fillStats(), skills: await skillTrends() };
}

async function currentSettings(): Promise<AppSettings & { mode: Mode | "custom" }> {
  const info = (await loadProfile()).applicationInfo;
  const settings = { dailyRun: info.dailyRun!, autoSubmit: info.autoSubmit! } as AppSettings;
  return { ...settings, mode: modeOf(settings) };
}

async function body(req: http.IncomingMessage, limit = 20000): Promise<any> {
  let data = "";
  for await (const chunk of req) {
    data += chunk;
    if (data.length > limit) throw new Error("Body too large");
  }
  return data ? JSON.parse(data) : {};
}

// Handles /api/ui/* (after the token check); false when not a UI route
export async function handleUiApi(req: http.IncomingMessage, res: http.ServerResponse, url: URL, json: Json): Promise<boolean> {
  if (!url.pathname.startsWith("/api/ui/")) return false;
  const route = `${req.method} ${url.pathname.slice("/api/ui".length)}`;
  const letter = url.pathname.match(/^\/api\/ui\/applications\/(\d+)\/cover-letter$/);
  const skip = url.pathname.match(/^\/api\/ui\/jobs\/(\d+)\/skip$/);
  const choose = url.pathname.match(/^\/api\/ui\/jobs\/(\d+)\/apply$/);
  const appStatus = url.pathname.match(/^\/api\/ui\/applications\/(\d+)\/status$/);
  const later = url.pathname.match(/^\/api\/ui\/jobs\/(\d+)\/later$/);
  const sentJob = url.pathname.match(/^\/api\/ui\/jobs\/(\d+)\/sent$/);
  const restore = url.pathname.match(/^\/api\/ui\/jobs\/(\d+)\/restore$/);
  const details = url.pathname.match(/^\/api\/ui\/jobs\/(\d+)$/);
  const act = url.pathname.match(/^\/api\/ui\/applications\/(\d+)\/(review|submit|retry|not-sent|sent)$/);
  const cancel = url.pathname.match(/^\/api\/ui\/applications\/(\d+)\/cancel-send$/);
  const shown = url.pathname.match(/^\/api\/ui\/applications\/(\d+)\/details$/);
  const replied = url.pathname.match(/^\/api\/ui\/applications\/(\d+)\/reply$/);
  const coded = url.pathname.match(/^\/api\/ui\/codes\/(\d+)$/);

  if (route === "GET /needs-you") {
    const result = await pool.query("SELECT count(*)::int AS count FROM applications WHERE status = 'manual_review'");
    json(res, 200, result.rows[0]);
  }
  else if (route === "GET /today") json(res, 200, await today());
  // What the bot is doing now and about when it will be ready (Today
  // asks every few seconds while something runs)
  else if (route === "GET /progress") {
    const waiting = (await pool.query(`SELECT count(*)::int AS n FROM applications WHERE status = 'queued'`)).rows[0].n;
    json(res, 200, progress(waiting, maxParallel(), await isPaused()));
  }
  else if (route === "GET /account") json(res, 200, { account: currentAccount() });
  else if (route === "POST /account") json(res, 200, await switchAccount((await body(req)).to === "demo" ? "demo" : "me"));
  else if (route === "GET /gmail") json(res, 200, await gmailStatus());
  else if (route === "POST /gmail/connect") json(res, 200, await startGmailConnect());
  else if (route === "POST /gmail/disconnect") json(res, 200, await disconnectGmail());
  // Verification codes waiting for the user (the code box)
  else if (route === "GET /codes") json(res, 200, { codes: pendingCodes() });
  else if (req.method === "POST" && coded) {
    const result = giveCode(Number(coded[1]), String((await body(req)).code ?? ""));
    json(res, 200, { ok: result === "ok", message: result === "bad" ? "That doesn't look like a code: type just the letters and numbers from the email." : result === "none" ? "That code isn't needed any more." : "Code received, sending…" });
  }
  else if (req.method === "POST" && replied) {
    const outcome = String((await body(req)).outcome) as ManualOutcome;
    json(res, 200, MANUAL_OUTCOMES.includes(outcome) ? await setManualReply(Number(replied[1]), outcome) : { ok: false, message: "Unknown reply" });
  }
  // Jobs the user applied to without the app (links): saved as sent so
  // they are never picked; "remove" takes back only ones added this way
  else if (route === "POST /applications/manual") {
    const input = await body(req);
    const links = String(input.links ?? "").match(/https?:\/\/\S+/g) ?? [];
    const action = input.remove === true ? deleteManual : recordApplied;
    const results = [];
    for (const link of links.slice(0, 50)) {
      results.push(await action(link).catch(error => ({ url: link, result: `❌ ${String(error).slice(0, 80)}` })));
    }
    json(res, 200, { results, more: links.length > 50 });
  }
  else if (route === "GET /update") json(res, 200, await updateStatus());
  else if (route === "POST /update") json(res, 200, actions.restart ? await startUpdate(actions.restart) : { ok: false, message: "Not available." });
  else if (route === "GET /job-filters") json(res, 200, await jobFiltersView());
  else if (route === "PUT /job-filters") { await saveJobFilters(await body(req)); json(res, 200, await jobFiltersView()); }
  // Phone view: notifications, and phones that get them
  else if (route === "GET /notifications") json(res, 200, { notifications: await listNotifications() });
  else if (route === "GET /push/key") json(res, 200, { key: await pushPublicKey() });
  else if (route === "POST /push/subscribe") json(res, 200, await addPushSubscription(await body(req)));
  else if (route === "POST /push/unsubscribe") json(res, 200, await removePushSubscription(String((await body(req)).endpoint ?? "")));
  else if (route === "GET /pause") json(res, 200, { paused: await isPaused() });
  else if (route === "POST /pause") json(res, 200, await setPaused((await body(req)).on === true));
  else if (req.method === "POST" && cancel) json(res, 200, await cancelSend(Number(cancel[1])));
  else if (req.method === "GET" && shown) {
    const details = await sentDetails(Number(shown[1]));
    json(res, details ? 200 : 404, details ?? { error: "Not found" });
  }
  else if (req.method === "POST" && skip) json(res, 200, await skipJob(Number(skip[1])));
  else if (req.method === "POST" && choose) json(res, 200, await chooseJob(Number(choose[1])));
  // "I sent it" on a job under "Applied, not sent yet": its open
  // application, else recorded like a link in "Applied without the app"
  else if (req.method === "POST" && sentJob) {
    const job = (await pool.query(`SELECT application_url FROM jobs WHERE id = $1`, [Number(sentJob[1])])).rows[0];
    json(res, job ? 200 : 404, job ? await markTabSubmitted(job.application_url) : { result: "Job not found" });
  }
  else if (req.method === "GET" && appStatus) json(res, 200, await applicationStatus(Number(appStatus[1])));
  else if (req.method === "POST" && later) json(res, 200, { ok: await recordChoice(Number(later[1]), "later") });
  else if (req.method === "POST" && restore) json(res, 200, await restoreJob(Number(restore[1])));
  else if (route === "GET /jobs/hidden") json(res, 200, { jobs: await savedJobs("hidden") });
  else if (req.method === "GET" && details) {
    const job = await jobDetails(Number(details[1]));
    json(res, job ? 200 : 404, job ?? { error: "Not found" });
  }
  else if (route === "GET /learning") json(res, 200, { learned: await loadLearning() });
  else if (route === "POST /learning/forget") json(res, 200, { learned: await forgetLesson((await body(req)).key) });
  else if (route === "GET /applications") json(res, 200, await applications());
  else if (req.method === "GET" && letter) json(res, 200, await coverLetterText(Number(letter[1])));
  else if (req.method === "POST" && act && actions.application) {
    json(res, 200, await actions.application(act[2] as "review", Number(act[1])));
  }
  else if (route === "GET /stats") json(res, 200, await stats());
  else if (route === "GET /settings") json(res, 200, await currentSettings());
  else if (route === "GET /profile") json(res, 200, await getProfile());
  else if (route === "PUT /profile") json(res, 200, await updateProfile(await body(req)));
  else if (route === "POST /profile/resume") {
    try { json(res, 200, await replaceResume(await body(req, 12_000_000))); }
    catch (error) { json(res, 400, { error: error instanceof Error ? error.message : "Could not save the resume" }); }
  }
  else if (route === "GET /answers") json(res, 200, await getAnswers());
  else if (route === "POST /answers/forget") json(res, 200, await forgetAnswer((await body(req)).question));
  else if (route === "PUT /settings") {
    const input = await body(req);
    let settings = validSettings(input, await currentSettings());
    // A mode change sets its switches; the rest stays as sent. Only
    // setMode counts: "mode" read back from GET is ignored, so saving
    // a switch by hand is never undone by the old mode.
    if (Object.hasOwn(MODES, input?.setMode)) settings = withMode(settings, input.setMode as Mode);
    await saveSettings(settings);
    json(res, 200, { ...settings, mode: modeOf(settings) });
  } else if (route === "POST /run/daily" && actions.daily) {
    if (dailyRunning) {
      json(res, 200, { started: false, message: "The morning routine is already running." });
    } else {
      dailyRunning = true;
      void actions.daily()
        .catch(error => console.error("Daily run failed:", error))
        .finally(() => { dailyRunning = false; });
      json(res, 200, { started: true, message: "Started: finding jobs and preparing applications. Results show on Today and Applications." });
    }
  } else if ((route === "POST /run/daily/now" || route === "POST /run/daily/cancel") && actions.countdown) {
    const go = route.endsWith("/now");
    json(res, 200, actions.countdown(go)
      ? { ok: true, message: go ? "Starting the morning routine now." : "Cancelled: no morning routine today. You can still run it from Today or Settings." }
      : { ok: false, message: "The morning routine isn't waiting to start." });
  } else if (route === "POST /run/restart" && actions.restart) {
    json(res, 200, await actions.restart());
  } else if (route === "POST /assistant") {
    const input = await body(req);
    json(res, 200, await chat(Array.isArray(input.messages) ? input.messages : [], String(input.screen ?? "")));
  } else if (route === "GET /keys") {
    json(res, 200, keyStatus());
  } else if (route === "POST /keys") {
    json(res, 200, await saveKeys(await body(req)));
  } else if (route === "GET /phone") {
    json(res, 200, await phoneStatus());
  } else if (route === "POST /phone") {
    json(res, 200, await enablePhone());
  } else if (route === "POST /run/replies" && actions.replies) {
    json(res, 200, await actions.replies());
  } else json(res, 404, { error: "Not found" });

  return true;
}

// The built web UI (ui/dist); any other path gets index.html
// From this file, not the working folder (the demo runs in backend/demo)
const UI_DIR = fileURLToPath(new URL("../../../ui/dist", import.meta.url)).replace(/[\\/]$/, "");
const TYPES: Record<string, string> = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json"
};

export async function serveUi(res: http.ServerResponse, pathname: string): Promise<void> {
  const file = path.resolve(UI_DIR, `.${decodeURIComponent(pathname)}`);
  const safe = file.startsWith(UI_DIR + path.sep) && path.extname(file) in TYPES;
  try {
    const data = await readFile(safe ? file : path.join(UI_DIR, "index.html"));
    // The page itself is checked again on every load, so a new build
    // shows at once; the built files have new names on every build
    const hashed = safe && /[\\/]assets[\\/]/.test(file);
    res.writeHead(200, {
      "content-type": safe ? TYPES[path.extname(file)]! : "text/html",
      "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-cache"
    });
    res.end(data);
  } catch {
    try {
      const index = await readFile(path.join(UI_DIR, "index.html"));
      res.writeHead(200, { "content-type": "text/html", "cache-control": "no-cache" });
      res.end(index);
    } catch {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("The web UI is not built yet: run npm run build in ui/");
    }
  }
}
