import { isPaused } from "../services/pause.js";
import { bot, telegramOn } from "./bot.js";
import { registerApplicationActions, applicationAction, startSendQueue } from "./applicationActions.js";
import { loadProfile } from "../auto_apply/profile.js";
import { scheduleDaily } from "../scheduler.js";
import { startExtensionApi } from "../api/extensionApi.js";
import { syncJobs } from "../services/jobSyncService.js";
import { countJobsSeenSince } from "../database/jobRepository.js";
import { gmailConnected } from "../services/gmailCodes.js";
import { checkReplies, replyTotals } from "../services/gmailResponses.js";
import { todayCounts } from "../api/todayJobs.js";
import { registerUiActions, saveDailySummary } from "../api/uiApi.js";
import { scheduleBackups } from "../services/dbBackup.js";
import { fetchCandidateDescriptions } from "../services/candidateDescriptions.js";
import { restartBot, startFixMissedFields, fixStatus } from "../services/botControl.js";

import {
  enqueueJobs,
  recoverInterrupted
} from "../database/applicationRepository.js";

import {
  runWorker
} from "../auto_apply/applicationWorker.js";
import { ensureJobFilters } from "../filters/jobFilters.js";
import { ensureNotifications, notify } from "../services/notify.js";

// One list for /help and for Telegram's command menu
const COMMANDS: [string, string][] = [
  ["apply", "Queue and prepare 5 new jobs now"],
  ["daily", "Run the daily routine now (sync jobs, 10 jobs, Greenhouse auto-submit)"],
  ["resume", "Continue preparing jobs already in the queue"],
  ["stats", "Counts, today's activity, failures"],
  ["prepared", "Latest prepared Greenhouse applications with buttons"],
  ["submitted", "All submitted applications"],
  ["export", "Download all submitted applications as CSV"],
  ["responses", "Check Gmail for company replies and save them (admin)"],
  ["applied", "Record jobs you applied to yourself: /applied <link>"],
  ["delete", "Remove a job added with /applied by mistake: /delete <link>"],
  ["help", "Show this list"]
];

async function main() {
  // The job filter function and default filters (Settings → Which jobs I look for)
  await ensureJobFilters();
  await ensureNotifications();

  bot.command("help", async ctx => {
    await ctx.reply(
      "🤖 AI Job Hunter commands\n\n" +
      COMMANDS.map(([name, text]) => `/${name} — ${text}`).join("\n") +
      "\n\nLever applications are filled with the Chrome extension; " +
      "Greenhouse ones are submitted here (or automatically, max 10/day)."
    );
  });

  bot.command("apply", async ctx => {
    console.log("Received /apply");

    try {
      const daily = await dailySettings();
      const { rows } = await enqueueJobs(5, { locations: daily.preferredLocations, share: daily.preferredShare, minScore: daily.minScore });

      await ctx.reply(
        `🚀 Added ${rows.length} jobs to the queue.`
      );

      void runWorker().catch(console.error);

    } catch (error) {
      console.error("Failed to queue jobs:", error);

      await ctx.reply("❌ Failed to queue jobs.");
    }
  });

  bot.command("resume", async ctx => {
    console.log("Received /resume");

    await ctx.reply("🚀 Resuming application queue.");

    // Processes queued applications only; prepared ones are never reopened
    void runWorker().catch(console.error);
  });

  registerApplicationActions(() => {
    void runWorker().catch(console.error);
  });

  // Daily run: sync new jobs from the GitHub lists, then queue and
  // prepare them. Verified Greenhouse applications are then
  // auto-submitted (profile autoSubmit).
  // Read again on every use: settings change in the web UI
  const dailySettings = async () => (await loadProfile()).applicationInfo.dailyRun!;

  // Morning routine: find jobs, queue every new one (then the best
  // older ones), check Gmail for replies, and send one plain message
  async function dailyRun() {
    // A failed sync still applies to jobs already in the database
    const syncStart = new Date();
    let found = "⚠️ I couldn't check for new jobs today (see the log).";
    let jobsFound: number | null = null;
    try {
      await syncJobs();
      jobsFound = await countJobsSeenSince(syncStart);
      found = `🔎 I found ${jobsFound} new job postings.`;
    } catch (error) {
      console.error("Job sync failed:", error);
    }

    // Descriptions of the jobs about to be shown or applied to (match
    // scores, cover letters); never stops the run
    await fetchCandidateDescriptions().catch(error => console.error("Job descriptions failed:", error));

    const daily = await dailySettings();
    // Manual mode: the user picks on Today; nothing is queued here
    const youPick = daily.pick === "you";
    const { rows, newJobs } = youPick
      ? { rows: [] as any[], newJobs: 0 }
      : await enqueueJobs(daily.applications, { locations: daily.preferredLocations, share: daily.preferredShare, minScore: daily.minScore });
    const greenhouse = rows.filter(r => /greenhouse\.io/i.test(r.application_url)).length;
    const lever = rows.length - greenhouse;

    // Company replies in the admin's Gmail
    let replies = "";
    let replyList: { company: string; outcome: string }[] | null = null;
    if (gmailConnected()) {
      try {
        const { changed } = await checkReplies();
        replyList = changed.map(c => ({ company: c.company, outcome: c.outcome }));
        const word: Record<string, string> = {
          rejected: "❌ said no", interview: "📞 wants an interview", assessment: "🧪 sent a test", offer: "🏆 made an offer!",
          next_step: "⏭️ moved you to the next step",
          confirmation: "✅ confirmed your application (marked as sent)"
        };
        replies = changed.length
          ? `📬 Replies:\n${changed.map(c => `   ${c.company} ${word[c.outcome] ?? c.outcome}`).join("\n")}`
          : "📬 No new replies from companies.";
      } catch (error) {
        console.error("Reply check failed:", error instanceof Error ? error.message : error);
        replies = "📬 I couldn't check your email today.";
      }
    }

    const { newJobs: extensionJobs } = await todayCounts();

    // Shown on the web UI's Today screen
    await saveDailySummary({
      at: new Date().toISOString(),
      jobsFound,
      applying: rows.length,
      newApplying: Math.min(newJobs, rows.length),
      greenhouse,
      lever,
      extensionJobs,
      replies: replyList
    });

    await bot.telegram.sendMessage(
      Number(process.env.TELEGRAM_CHAT_ID),
      [
        "☀️ Good morning! Here is today:",
        "",
        found,
        rows.length
          ? `🤖 I'm applying to ${rows.length} job(s) for you` +
            (newJobs ? ` (${Math.min(newJobs, rows.length)} posted since yesterday)` : "") + "." +
            (greenhouse ? `\n   ${greenhouse} Greenhouse: I send these myself.` : "") +
            (lever ? `\n   ${lever} Lever: I fill them, you press Submit in the Chrome extension.` : "")
          : youPick
            ? "🎮 You pick today: open the app (Today) and press Apply on the jobs you want."
            : "🤖 No Greenhouse or Lever jobs to apply to today.",
        extensionJobs
          ? `👉 Your turn: ${extensionJobs} new job(s) on Workday and company sites.\n   Open the Chrome extension → Today's jobs.`
          : "👉 No new Workday or company-site jobs today.",
        replies
      ].filter(Boolean).join("\n")
    ).catch(console.error);

    // The phone: one short summary
    await notify("morning", "Good morning",
      [
        jobsFound === null ? "I couldn't check for new jobs." : `${jobsFound} new job postings.`,
        rows.length ? `Applying to ${rows.length} job(s) for you.` : youPick ? "Pick today's jobs on your PC." : "",
        extensionJobs ? `${extensionJobs} job(s) wait for you on the PC (Workday and company sites).` : "",
        replyList?.length ? `${replyList.length} new company repl${replyList.length === 1 ? "y" : "ies"}.` : ""
      ].filter(Boolean).join(" "));

    void runWorker().catch(console.error);
  }

  bot.command("daily", async ctx => {
    console.log("Received /daily");
    await ctx.reply("🌅 Starting the daily run now.");
    await dailyRun().catch(error => console.error("Daily run failed:", error));
  });

  // Admin only: company replies in Gmail, matched to submissions and
  // saved (label and date only); also runs after the daily run
  const replyIcon: Record<string, string> = {
    offer: "🏆", interview: "📞", assessment: "🧪", next_step: "⏭️", rejected: "❌"
  };

  async function replyReport(): Promise<{ text: string; changed: number }> {
    const { checked, changed } = await checkReplies();
    const t = await replyTotals();
    const date = (d: Date) => d.toISOString().slice(5, 10);

    return {
      changed: changed.length,
      text:
        `📬 Replies: ${checked} new email(s) checked` +
        (changed.length
          ? `\n\n${changed.map(c => `${replyIcon[c.outcome] ?? "•"} ${date(c.receivedAt)} ${c.company} — ${c.title}: ${c.markedSent ? "confirmed by email, marked as sent" : c.outcome}`).join("\n")}`
          : "; no new interviews, assessments or rejections.") +
        `\n\nAll ${t.submitted} submitted: ${t.answered} replied · 🏆 ${t.offer} · 📞 ${t.interview} · 🧪 ${t.assessment} · ⏭️ ${t.next_step} · ❌ ${t.rejected}` +
        (t.outside_rejected || t.outside_positive
          ? `\nApplied outside the app: ❌ ${t.outside_rejected} · ⏭️📞🧪🏆 ${t.outside_positive}`
          : "")
    };
  }

  bot.command("responses", async ctx => {
    if (!gmailConnected()) {
      await ctx.reply("Gmail isn't connected. Connect it in the app: Settings → Connect Gmail.");
      return;
    }

    await ctx.reply("📬 Checking Gmail for company replies…");

    try {
      await ctx.reply((await replyReport()).text);
    } catch (error) {
      await ctx.reply(`Could not check Gmail: ${error instanceof Error ? error.message : String(error)}`);
    }
  });

  // Buttons in the web UI
  registerUiActions({
    daily: dailyRun,
    // Manual: a Greenhouse or Lever job chosen on Today is prepared now
    prepare: () => { void runWorker().catch(console.error); },
    replies: () => checkReplies(),
    application: applicationAction,
    restart: restartBot,
    fixFields: () => startFixMissedFields(text =>
      bot.telegram.sendMessage(Number(process.env.TELEGRAM_CHAT_ID), text.slice(0, 4000))),
    fixStatus
  });

  // logs/ is outside git (.gitignore)
  // Paused: the morning run waits and runs after Resume the same day
  scheduleDaily(async () => {
    const daily = await dailySettings();
    return { ...daily, enabled: daily.enabled && !(await isPaused()) };
  }, "logs/last-daily-run.txt", dailyRun);

  // Applications waiting out their 10 minutes are sent when due
  startSendQueue();

  // Daily database copy in backups/db/ (newest 14 kept)
  scheduleBackups(message => {
    void bot.telegram.sendMessage(Number(process.env.TELEGRAM_CHAT_ID),
      `⚠️ Today's database backup failed: ${message.slice(0, 300)}`).catch(console.error);
  });

  // Local API used by the Chrome extension (127.0.0.1 only)
  startExtensionApi();

  if (telegramOn) {
    await bot.telegram.getMe();

    // Shows the commands in Telegram's "/" menu
    await bot.telegram.setMyCommands(
      COMMANDS.map(([command, description]) => ({ command, description }))
    ).catch(error => console.log("Could not set command menu:", error instanceof Error ? error.message : error));

    console.log("Telegram bot is running...");
  } else {
    console.log("Telegram is off (no TELEGRAM_BOT_TOKEN): the website does everything.");
  }

  // Applications left in 'processing' by a crash or a stopped bot
  const recovered = await recoverInterrupted().catch(error => {
    console.error("Recovery failed:", error);
    return [];
  });

  if (recovered.length) {
    const summary = recovered.map(r => `${r.n} → ${r.status}`).join(", ");
    console.log(`Recovered interrupted applications: ${summary}`);
    await bot.telegram.sendMessage(
      Number(process.env.TELEGRAM_CHAT_ID),
      `♻️ The bot was stopped during a run. Recovered: ${summary}. Continuing the queue now.`
    ).catch(console.error);
  }

  // Process applications still waiting in the queue
  void runWorker().catch(console.error);

  if (telegramOn) await bot.launch();
}

main().catch(console.error);

function stopBot(signal: string) {
  if (!telegramOn) process.exit(0);
  try {
    bot.stop(signal);
  } catch {}
}

process.once("SIGINT", () => stopBot("SIGINT"));
process.once("SIGTERM", () => stopBot("SIGTERM"));