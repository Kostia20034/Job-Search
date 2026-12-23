/*
 * The starting point of the app
 *
 * In plain words: this is the first file that runs. It switches everything on: the website you
 * see, the regular checks for new jobs and email replies, the morning phone note and the daily
 * backup. The work itself is done in the other files.
 */

import "dotenv/config";
import { applicationAction } from "./services/applicationActions.js";
import { scheduleDaily } from "./scheduler.js";
import { startExtensionApi } from "./api/extensionApi.js";
import { checkReplies, scheduleEmailChecks } from "./services/gmailResponses.js";
import { registerUiActions } from "./api/uiApi.js";
import { scheduleBackups } from "./services/dbBackup.js";
import { restartBot, startedByLoop } from "./services/botControl.js";
import { recoverInterrupted } from "./database/applicationRepository.js";
import { ensureJobFilters } from "./filters/jobFilters.js";
import { ensureNotifications, notify } from "./services/notify.js";
import { checkJobs, scheduleJobChecks } from "./services/jobChecks.js";
import { ELIGIBLE_JOB_SQL, NEW_JOB_SQL } from "./filters/eligibility.js";
import { pool } from "./database/connection.js";

// The app's background process: the local server (web UI and Chrome
// extension), job checks and email checks every 2 hours, one short
// phone note each morning, and daily backups.

// The morning note on the phone: new jobs since yesterday and tests due
// soon (company replies get their own notes when they arrive)
async function morningNote() {
  const newJobs = (
    await pool
      .query(`SELECT count(*)::int AS n FROM jobs j WHERE ${ELIGIBLE_JOB_SQL} AND ${NEW_JOB_SQL}`)
      .catch(() => ({ rows: [{ n: 0 }] }))
  ).rows[0].n as number;
  const testsDue: string[] = (
    await pool
      .query(
        `
    SELECT DISTINCT COALESCE(s.company_name, r.company_hint, r.sender_domain) AS company
    FROM email_replies r LEFT JOIN submissions s ON s.id = r.submission_id
    WHERE r.outcome = 'assessment' AND r.deadline BETWEEN NOW() AND NOW() + INTERVAL '2 days'
  `
      )
      .catch(() => ({ rows: [] }))
  ).rows.map(r => r.company);
  if (!newJobs && !testsDue.length) return;
  await notify(
    "morning",
    "Good morning",
    [
      newJobs ? `${newJobs} new job${newJobs === 1 ? "" : "s"} for you on Today.` : "",
      testsDue.length ? `Test due soon: ${testsDue.join(", ")}.` : ""
    ]
      .filter(Boolean)
      .join(" ")
  );
}

// Switches the parts on one by one, in the order they need each other
async function main() {
  // The job filter function and default filters (Today's filter bar)
  await ensureJobFilters();
  await ensureNotifications();

  // Buttons in the web UI
  registerUiActions({
    jobs: checkJobs,
    replies: () => checkReplies(),
    application: applicationAction,
    restart: restartBot
  });

  // New jobs and company replies: every 2 hours
  scheduleJobChecks();
  scheduleEmailChecks();

  // One phone note a day, at 8:00 (or as soon as the PC is on after that)
  scheduleDaily(async () => ({ enabled: true, time: "08:00" }), "logs/last-morning-note.txt", morningNote);

  // Daily database copy in backups/db/ (newest 14 kept)
  scheduleBackups(message => {
    console.error(`Database backup failed: ${message}`);
    void notify("morning", "Today's database backup failed", "See backend/logs/bot.log on your PC.");
  });

  // Local server: the web UI and the Chrome extension (127.0.0.1 only)
  startExtensionApi();

  // Applications left in 'processing' by a crash or a stopped bot
  const recovered = await recoverInterrupted().catch(error => {
    console.error("Recovery failed:", error);
    return [];
  });
  if (recovered.length) {
    console.log(
      `Recovered interrupted applications: ${recovered.map(r => `${r.n} → ${r.status}`).join(", ")}`
    );
  }

  console.log("CS Basher is running: http://127.0.0.1:4317");
  // Asked now (it takes a second), so Restart app answers at once
  void startedByLoop();
}

main().catch(console.error);

process.once("SIGINT", () => process.exit(0));
process.once("SIGTERM", () => process.exit(0));
