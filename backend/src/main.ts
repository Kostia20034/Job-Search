import "dotenv/config";
import { isPaused } from "./services/pause.js";
import { applicationAction, setStartWorker, startSendQueue } from "./services/applicationActions.js";
import { loadProfile } from "./auto_apply/profile.js";
import { scheduleDaily, recordRun } from "./scheduler.js";
import { startExtensionApi } from "./api/extensionApi.js";
import { syncJobs } from "./services/jobSyncService.js";
import { countJobsSeenSince } from "./database/jobRepository.js";
import { gmailConnected } from "./services/gmailCodes.js";
import { checkReplies } from "./services/gmailResponses.js";
import { todayCounts } from "./api/todayJobs.js";
import { registerUiActions, saveDailySummary } from "./api/uiApi.js";
import { scheduleBackups } from "./services/dbBackup.js";
import { fetchCandidateDescriptions } from "./services/candidateDescriptions.js";
import { restartBot } from "./services/botControl.js";
import { enqueueJobs, recoverInterrupted } from "./database/applicationRepository.js";
import { runWorker } from "./auto_apply/applicationWorker.js";
import { ensureJobFilters } from "./filters/jobFilters.js";
import { ensureNotifications, notify } from "./services/notify.js";
import { routineStep, countdownBeforeRun, decideCountdown } from "./services/runProgress.js";
import { scheduleIssueChecks } from "./services/githubIssues.js";
import { pool } from "./database/connection.js";

// The app's background process: the local server (web UI and Chrome
// extension), the morning routine, the send queue and daily backups.

// Read again on every use: settings change in the web UI
const dailySettings = async () => (await loadProfile()).applicationInfo.dailyRun!;

// Morning routine: find jobs, queue every new one (then the best older
// ones), check Gmail for replies, and leave one short summary (Today in
// the app, and the phone)
async function dailyRun() {
  try {
    await routineSteps();
  } finally {
    routineStep(null);
  }
  // Prepares what was queued; Today shows how many are left and when
  // they will be ready, and the phone gets one note when they are
  void runWorker().catch(console.error);
}

async function routineSteps() {
  // A failed sync still applies to jobs already in the database
  const syncStart = new Date();
  let jobsFound: number | null = null;
  routineStep("jobs");
  try {
    await syncJobs();
    jobsFound = await countJobsSeenSince(syncStart);
  } catch (error) {
    console.error("Job sync failed:", error);
  }

  // Descriptions of the jobs about to be shown or applied to (match
  // scores, cover letters); never stops the run
  routineStep("descriptions");
  await fetchCandidateDescriptions().catch(error => console.error("Job descriptions failed:", error));

  routineStep("picking");
  const daily = await dailySettings();
  // Manual mode: the user picks on Today; nothing is queued here
  const youPick = daily.pick === "you";
  const { rows, newJobs } = youPick
    ? { rows: [] as any[], newJobs: 0 }
    : await enqueueJobs(daily.applications, { minScore: daily.minScore, maxAgeDays: daily.maxAgeDays });
  const greenhouse = rows.filter(r => /greenhouse\.io/i.test(r.application_url)).length;

  // Company replies (Gmail, when connected)
  let replyList: { company: string; outcome: string }[] | null = null;
  if (gmailConnected()) {
    routineStep("replies");
    try {
      const { changed } = await checkReplies();
      replyList = changed.map(c => ({ company: c.company, outcome: c.outcome }));
    } catch (error) {
      console.error("Reply check failed:", error instanceof Error ? error.message : error);
    }
  }

  const { newJobs: extensionJobs } = await todayCounts();

  // Tests whose deadline (from the company's email) is in the next 2 days
  const testsDue: string[] = (await pool.query(`
    SELECT DISTINCT COALESCE(s.company_name, r.company_hint, r.sender_domain) AS company
    FROM email_replies r LEFT JOIN submissions s ON s.id = r.submission_id
    WHERE r.outcome = 'assessment' AND r.deadline BETWEEN NOW() AND NOW() + INTERVAL '2 days'
  `).catch(() => ({ rows: [] }))).rows.map(r => r.company);

  // Shown on the web UI's Today screen
  await saveDailySummary({
    at: new Date().toISOString(),
    jobsFound,
    applying: rows.length,
    newApplying: Math.min(newJobs, rows.length),
    greenhouse,
    lever: rows.length - greenhouse,
    extensionJobs,
    replies: replyList
  });

  // The phone: one short summary
  await notify("morning", "Good morning",
    [
      jobsFound === null ? "I couldn't check for new jobs." : `${jobsFound} new job postings.`,
      rows.length ? `Applying to ${rows.length} job(s) for you.` : youPick ? "Pick today's jobs on your PC." : "",
      extensionJobs ? `${extensionJobs} job(s) wait for you on the PC (Workday and company sites).` : "",
      replyList?.length ? `${replyList.length} new company repl${replyList.length === 1 ? "y" : "ies"}.` : "",
      testsDue.length ? `Test due soon: ${testsDue.join(", ")}.` : ""
    ].filter(Boolean).join(" "));
}

const LAST_RUN_FILE = "logs/last-daily-run.txt";
let routineRunning = false;

// One morning routine at a time, whoever started it
async function dailyOnce() {
  if (routineRunning) return;
  routineRunning = true;
  try {
    await dailyRun();
  } finally {
    routineRunning = false;
  }
}

async function main() {
  // The job filter function and default filters (Settings → Which jobs I look for)
  await ensureJobFilters();
  await ensureNotifications();

  setStartWorker(() => { void runWorker().catch(console.error); });

  // Buttons in the web UI
  registerUiActions({
    // By hand: counts as today's run (the scheduled one is skipped);
    // pressed during the countdown it starts at once
    daily: async () => {
      if (decideCountdown(true)) return;
      recordRun(LAST_RUN_FILE);
      await dailyOnce();
    },
    countdown: (go: boolean) => decideCountdown(go),
    // Manual: a Greenhouse or Lever job chosen on Today is prepared now
    prepare: () => { void runWorker().catch(console.error); },
    replies: () => checkReplies(),
    application: applicationAction,
    restart: restartBot
  });

  // Paused: the morning run waits and runs after Resume the same day
  scheduleDaily(async () => {
    const daily = await dailySettings();
    return { ...daily, enabled: daily.enabled && !(await isPaused()) };
  }, LAST_RUN_FILE, async () => {
    // A minute's notice on Today: Start now or Cancel (today's run
    // is then skipped)
    if (await countdownBeforeRun(60_000)) await dailyOnce();
    else console.log("Morning routine cancelled for today.");
  });

  // Applications waiting out their minute are sent when due
  startSendQueue();

  // Daily database copy in backups/db/ (newest 14 kept)
  scheduleBackups(message => {
    console.error(`Database backup failed: ${message}`);
    void notify("morning", "Today's database backup failed", "See backend/logs/bot.log on your PC.");
  });

  // Owner only (GITHUB_ISSUES_REPO in .env): new problem reports on
  // GitHub become a notification and a line on Today, checked hourly
  scheduleIssueChecks();

  // Local server: the web UI and the Chrome extension (127.0.0.1 only)
  startExtensionApi();

  // Applications left in 'processing' by a crash or a stopped bot
  const recovered = await recoverInterrupted().catch(error => {
    console.error("Recovery failed:", error);
    return [];
  });
  if (recovered.length) {
    console.log(`Recovered interrupted applications: ${recovered.map(r => `${r.n} → ${r.status}`).join(", ")}`);
  }

  // Process applications still waiting in the queue
  void runWorker().catch(console.error);
  console.log("CS Basher is running: http://127.0.0.1:4317");
}

main().catch(console.error);

process.once("SIGINT", () => process.exit(0));
process.once("SIGTERM", () => process.exit(0));
