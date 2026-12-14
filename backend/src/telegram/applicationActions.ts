import { randomBytes } from "node:crypto";
import { Markup } from "telegraf";

import { bot } from "./bot.js";
import { pool } from "../database/connection.js";
import { runApplication } from "../auto_apply/runApplication.js";
import { platformFor } from "../auto_apply/platforms.js";
import { loadProfile } from "../auto_apply/profile.js";
import { isPaused } from "../services/pause.js";
import { SEND_DELAY_MINUTES, waitingToSend } from "../database/sendQueue.js";
import { recordApplied, deleteManual } from "../database/manualApplications.js";
import { gmailConnected, waitForEmailCode, GREENHOUSE_CODE } from "../services/gmailCodes.js";
import { waitForCode, attachTelegramMessage, pendingCount, applicationForTelegramReply, giveCode } from "../services/codeRequests.js";
import { isDemoAccount, DEMO_REFUSED } from "../config/account.js";
import { notify } from "../services/notify.js";

type Row = {
  id: number;
  company_name: string;
  title: string;
  application_url: string;
  status: string;
  last_error: string | null;
  form_data: {
    validation?: { filled?: number; required?: number };
    unresolved?: { required?: boolean }[];
    submission?: { clickedAt?: string };
    // Manual mode: the user pressed Apply on this job
    chosen?: boolean;
    sendCancelled?: boolean;
  };
};

type Button = ReturnType<typeof Markup.button.callback>;

const chatId = () => Number(process.env.TELEGRAM_CHAT_ID);

const REVIEWABLE = ["ready_for_review", "manual_review", "approved"];

// SQL condition for applications the app submits itself (Greenhouse);
// matches the hosts in auto_apply/platforms.ts
const IS_GREENHOUSE = "(application_url ILIKE 'https://%greenhouse.io/%')";
const SUBMITTABLE = ["ready_for_review", "approved"];

const icons: Record<string, string> = {
  ready_for_review: "✅", manual_review: "✏️", approved: "👍",
  submitted: "🎉", failed: "❌", job_closed: "🚫", processing: "⏳"
};

// Applications with an open browser in this bot process
const busy = new Set<number>();

// True while a review or sending window is open
export const browserWindowsOpen = () => busy.size > 0;

// "Submit all" button tokens -> application IDs shown to the user
const batches = new Map<string, number[]>();

// Submissions run one at a time
let submissions: Promise<unknown> = Promise.resolve();

// With Gmail connected the code is read from it first; otherwise the
// user types it in the app's code box or replies in Telegram
async function codeFromGmail(id: number, company: string): Promise<string | null> {
  if (!gmailConnected()) return null;

  try {
    // The email is sent when submit is clicked, shortly before
    // the code prompt is detected
    const code = await waitForEmailCode(GREENHOUSE_CODE, Date.now() - 2 * 60 * 1000);

    if (code) await send(`📧 Read the verification code for #${id} ${company} from Gmail.`).catch(() => {});

    return code;
  } catch (error) {
    console.error("Gmail code lookup failed:", String(error));
    await send(`⚠️ Could not read Gmail (${String(error).slice(0, 200)}).`).catch(() => {});
    return null;
  }
}

async function askForCode(
  id: number,
  company: string,
  attempt: "first" | "retry"
): Promise<string | null> {

  const fromGmail = await codeFromGmail(id, company);

  if (fromGmail) return fromGmail;

  // The app's code box shows it at once; Telegram too, when set up
  const waiting = waitForCode(id, company, attempt === "retry");
  void notify("code", `${company} needs a verification code`, "Open the app on your PC and paste the code from the email (10 minutes).");
  try {
    const prompt = await bot.telegram.sendMessage(
      chatId(),
      (attempt === "retry" ? "❗ That code was not accepted.\n\n" : "") +
      `📧 Greenhouse emailed a verification code for ${company} (#${id}).\n\n` +
      "Copy it from the email and paste it here (or in the app) within 10 minutes.",
      { reply_markup: { force_reply: true, input_field_placeholder: "8-character code" } }
    );
    attachTelegramMessage(id, prompt.message_id);
  } catch {
    // No Telegram: the app's code box is enough
  }

  const code = await waiting;
  if (!code) {
    void send(`⌛ No code received for #${id} ${company}. Submission stopped; press Submit again when ready.`).catch(() => {});
  }
  return code;
}

async function load(ids: number[]): Promise<Row[]> {
  const result = await pool.query(
    `SELECT id, company_name, title, application_url, status, last_error, form_data
     FROM applications WHERE id = ANY($1::int[]) ORDER BY id`,
    [ids]
  );

  return result.rows;
}

// Only Greenhouse is submitted by the app; other platforms reject
// automated browsers and are submitted with the Chrome extension
function botSubmits(row: Row): boolean {
  return platformFor(row.application_url)?.name === "greenhouse";
}

function describe(row: Row): string {
  const v = row.form_data?.validation;
  const open = (row.form_data?.unresolved ?? []).filter(u => u.required).length;

  const counts = v?.required
    ? ` — ${v.filled ?? 0}/${v.required}${open ? `, ${open} open` : ""}`
    : "";

  const via = botSubmits(row) ? "" : " · submit via Chrome extension";

  return `${icons[row.status] || "•"} #${row.id} ${row.company_name}${counts}${via}\n    ${row.title}`;
}

function buttonsFor(row: Row): Button[] {
  const buttons: Button[] = [];

  if (REVIEWABLE.includes(row.status)) {
    buttons.push(Markup.button.callback(`🔍 Review #${row.id}`, `rv:${row.id}`));
  }

  if (SUBMITTABLE.includes(row.status) && botSubmits(row)) {
    buttons.push(Markup.button.callback(`🚀 Submit #${row.id}`, `sb:${row.id}`));
  }

  // Submit was clicked but not confirmed: only the user can tell
  // (from their email) that nothing was sent
  if (row.status === "failed" && row.form_data?.submission?.clickedAt) {
    buttons.push(Markup.button.callback(`📭 No email: submit again #${row.id}`, `ns:${row.id}`));
  }

  return buttons;
}

async function send(text: string, keyboard: Button[][] = []) {
  return bot.telegram.sendMessage(chatId(), text.slice(0, 4000), {
    link_preview_options: { is_disabled: true },
    ...(keyboard.length ? { reply_markup: Markup.inlineKeyboard(keyboard).reply_markup } : {})
  });
}

// Summary of applications with review and submit buttons
// Lists Greenhouse applications with buttons. Other platforms are
// handled in the Chrome extension, so they only appear as a count.
export async function sendApplicationList(ids: number[], heading: string) {
  const all = await load(ids);
  const rows = all.filter(botSubmits);
  const extension = all.filter(row => !botSubmits(row));

  const extensionReady = extension.filter(row => SUBMITTABLE.includes(row.status)).length;
  const extensionManual = extension.filter(row => row.status === "manual_review").length;
  const extensionLine = extensionReady || extensionManual
    ? `\n\n🧩 Chrome extension: ${extensionReady} ready, ${extensionManual} need your input`
    : "";

  if (!rows.length) {
    await send(`${heading}\n\n${extension.length ? "No Greenhouse applications." : "No applications."}${extensionLine}`);
    return;
  }

  const keyboard = rows.map(buttonsFor).filter(row => row.length);
  const ready = rows.filter(row => SUBMITTABLE.includes(row.status)).map(row => row.id);

  if (ready.length > 1) {
    const token = randomBytes(6).toString("hex");
    batches.set(token, ready);
    keyboard.push([Markup.button.callback(`🚀 Submit all ready (${ready.length})`, `sa:${token}`)]);
  }

  await send(`${heading}\n\n${rows.map(describe).join("\n")}${extensionLine}`, keyboard);
}

async function review(id: number) {
  const [row] = await load([id]);

  if (!row || !REVIEWABLE.includes(row.status)) {
    await send(`#${id} cannot be reviewed (status: ${row?.status ?? "missing"}).`);
    return;
  }

  busy.add(id);

  await send(
    `🔍 Opening ${row.company_name} on your computer.\n\n` +
    "Fill the fields outlined in red, then click \"🚀 Save & submit\" " +
    "at the top right: the app saves your answers and submits.\n" +
    "\"💾 Save only\" keeps them for later. " +
    "Closing the window without either discards changes."
  );

  try {
    const outcome = await runApplication(row.application_url, "--review", undefined, submitOptions(id, row.company_name))
      .finally(() => releaseCrashedSubmission(id));
    const [after] = await load([id]);

    if (!after) return;

    if (after.status === "submitted") {
      await send(`🎉 Submitted: ${after.company_name} — ${after.title}`);
    } else if (/^review_/.test(outcome)) {
      await send(`Review of #${id} ${after.company_name} ended without saving.`, [buttonsFor(after)]);
    } else {
      await send(`💾 Review saved\n\n${describe(after)}`, [buttonsFor(after)]);
    }

  } catch (error) {
    console.error("Review failed:", error);
    await send(`❌ Review of #${id} failed: ${String(error).slice(0, 300)}`);
  } finally {
    busy.delete(id);
  }
}

// via: "telegram" (button press) or "auto" (standing approval)
async function submitOne(id: number, via: "telegram" | "auto" | "choice" = "telegram"): Promise<string> {
  if (isDemoAccount()) return `🛑 #${id}: ${DEMO_REFUSED}`;
  // Approval and claim in one step; only ready or approved
  // applications can move to processing, so a row can never be
  // submitted twice.
  const claimed = await pool.query(`
    UPDATE applications
    SET status = 'processing',
        last_error = NULL,
        updated_at = NOW(),
        form_data = form_data || jsonb_build_object('approval',
          jsonb_build_object('state', 'approved', 'approvedAt', NOW(), 'via', $3::text))
    WHERE id = $1 AND status = ANY($2::text[])
    RETURNING application_url, company_name
  `, [id, SUBMITTABLE, via]);

  const app = claimed.rows[0];

  if (!app) {
    const [row] = await load([id]);
    return `⚠️ #${id} not submitted (status: ${row?.status ?? "missing"}).`;
  }

  busy.add(id);

  try {
    await runApplication(app.application_url, "--submit", undefined, submitOptions(id, app.company_name));
  } catch (error) {
    console.error("Submission failed:", error);
  } finally {
    busy.delete(id);
  }

  await releaseCrashedSubmission(id);

  const [row] = await load([id]);

  if (!row) return `⚠️ #${id} disappeared.`;

  if (row.status === "submitted") {
    return `🎉 Submitted: ${row.company_name} — ${row.title}`;
  }

  return `⛔ Not submitted: ${row.company_name} (${row.status})\n${row.last_error ?? ""}`.trim();
}

// Code relay and CAPTCHA notice for a run that may submit
function submitOptions(id: number, company: string) {
  return {
    onCodeRequest: (attempt: "first" | "retry") => askForCode(id, company, attempt),
    onHumanRequest: (reason: string) => {
      void send(
        `🧩 ${company} (#${id}): ${reason}.\n\n` +
        "Solve it in the browser window on your computer within 5 minutes; " +
        "the app then finishes the submission."
      ).catch(console.error);
    }
  };
}

// A crash may leave the row in processing. If the submit
// button was clicked, never make it submittable again.
async function releaseCrashedSubmission(id: number): Promise<void> {
  await pool.query(`
    UPDATE applications
    SET status = CASE WHEN form_data->'submission' ? 'clickedAt'
                      THEN 'failed' ELSE 'approved' END,
        last_error = CASE WHEN form_data->'submission' ? 'clickedAt'
                      THEN 'Submission crashed after clicking submit. Check your email before retrying.'
                      ELSE 'Submission crashed before clicking submit.' END,
        updated_at = NOW()
    WHERE id = $1 AND status = 'processing'
  `, [id]);
}

function queueSubmissions(ids: number[]) {
  submissions = submissions.then(async () => {
    for (const id of ids) {
      const message = await submitOne(id).catch(error => `❌ #${id}: ${String(error).slice(0, 300)}`);
      const [row] = await load([id]);
      await send(message, row ? [buttonsFor(row)] : []).catch(console.error);
    }
  });
}

async function autoSubmittedToday(): Promise<number> {
  const result = await pool.query(`
    SELECT COUNT(*)::int AS n FROM applications
    WHERE submitted_at >= date_trunc('day', NOW())
      AND form_data->'approval'->>'via' = 'auto'
      AND ${IS_GREENHOUSE}
  `);

  return Number(result.rows[0].n);
}

// Standing approval from profile.applicationInfo.autoSubmit:
// fully verified Greenhouse applications from a batch are submitted
// without a button press, one at a time, never more than the daily
// cap (re-checked before each one). Sends one summary message.
// Returns the IDs taken for auto-submission.
// Verified Greenhouse applications from a batch: the ones the user
// chose (Manual's Apply) and, with the standing approval, up to the
// daily cap. They are not sent now: each gets a send time 10 minutes
// ahead (form_data.sendAt) and is sent by startSendQueue unless the
// user cancels it. Returns the ids that will be sent.
export async function autoSubmitReady(ids: number[]): Promise<number[]> {
  const settings = (await loadProfile()).applicationInfo.autoSubmit;

  if (!ids.length || settings?.testMode) return [];

  const ready = (await load(ids)).filter(row =>
    row.status === "ready_for_review" &&
    platformFor(row.application_url)?.name === "greenhouse" &&
    !row.form_data?.sendCancelled
  );

  // Manual mode: the user pressed Apply on this very job (approval
  // via "choice"); outside the daily cap
  const picked = ready.filter(row => row.form_data?.chosen === true).map(row => row.id);

  const cap = settings?.dailyCap ?? 0;
  const remaining = settings?.greenhouse ? cap - await autoSubmittedToday() - await waitingToSend("auto") : 0;
  const standing = ready
    .filter(row => !picked.includes(row.id))
    .slice(0, Math.max(0, remaining))
    .map(row => row.id);

  const sendAt = new Date(Date.now() + SEND_DELAY_MINUTES * 60_000).toISOString();
  for (const [list, via] of [[picked, "choice"], [standing, "auto"]] as const) {
    if (!list.length) continue;
    await pool.query(`
      UPDATE applications
      SET form_data = form_data || jsonb_build_object('sendAt', $2::text, 'sendVia', $3::text)
      WHERE id = ANY($1::int[]) AND status = 'ready_for_review'
    `, [list, sendAt, via]);
  }

  return [...picked, ...standing];
}

// Every 30 seconds: sends the applications whose 10 minutes are over.
// Held (not dropped) while paused or in test mode. A row is taken by
// removing its send time first, so it is never sent twice.
export function startSendQueue(): void {
  let checking = false;
  const check = async () => {
    if (checking) return;
    checking = true;
    try {
      if (await isPaused()) return;
      const settings = (await loadProfile()).applicationInfo.autoSubmit;
      if (settings?.testMode) return;

      const due = (await pool.query(`
        UPDATE applications
        SET form_data = form_data - 'sendAt' - 'sendVia'
        WHERE status = 'ready_for_review' AND form_data ? 'sendAt'
          AND (form_data->>'sendAt')::timestamptz <= NOW()
        RETURNING id, form_data->>'sendVia' AS via
      `)).rows.map(r => ({ id: Number(r.id), via: r.via === "choice" ? "choice" as const : "auto" as const }));
      if (!due.length) return;

      const cap = settings?.dailyCap ?? 0;
      submissions = submissions.then(async () => {
        const lines: string[] = [];
        for (const { id, via } of due) {
          if (via === "auto" && await autoSubmittedToday() >= cap) {
            lines.push(`⏸ #${id}: daily cap of ${cap} reached, left for you`);
            continue;
          }
          lines.push(await submitOne(id, via).catch(error => `❌ #${id}: ${String(error).slice(0, 200)}`));
        }
        const rows = await load(due.map(d => d.id));
        const sent = rows.filter(r => r.status === "submitted");
        if (sent.length) {
          await notify("sent", `Sent ${sent.length} application${sent.length === 1 ? "" : "s"}`,
            sent.map(r => `${r.company_name}: ${r.title}`).join("\n"));
        }
        const keyboard = rows.filter(r => r.status !== "submitted").map(buttonsFor).filter(b => b.length);
        await send(`🤖 Sent by the app (Greenhouse): ${await autoSubmittedToday()}/${cap} today\n\n${lines.join("\n")}`, keyboard).catch(console.error);
      });
    } catch (error) {
      console.error("Send queue check failed:", error instanceof Error ? error.message : error);
    } finally {
      checking = false;
    }
  };
  setInterval(check, 30_000);
  void check();
}

// After "/applied" or "/delete" without links, the next message with
// links (within 10 minutes) is handled as that command
let awaitingLinks: { kind: "applied" | "delete"; until: number } | null = null;

async function handleLinkCommand(
  kind: "applied" | "delete",
  text: string,
  reply: (text: string) => Promise<unknown>
) {
  const links = text.match(/https?:\/\/\S+/g) ?? [];

  if (!links.length) {
    awaitingLinks = { kind, until: Date.now() + 10 * 60 * 1000 };

    await reply(kind === "applied"
      ? "📝 Paste the links of jobs you already applied to, one per line. They are saved as submitted and the daily run skips them."
      : "🗑 Paste the link(s) of jobs you added with /applied by mistake. Only entries you added by hand can be removed.");
    return;
  }

  const action = kind === "applied" ? recordApplied : deleteManual;
  const results = [];

  for (const link of links.slice(0, 50)) {
    results.push(await action(link).catch(error => ({ url: link, result: `❌ ${String(error).slice(0, 80)}` })));
  }

  const heading = kind === "applied" ? "📝 Recorded previous applications:\n\n" : "";
  const more = links.length > 50 ? `\n\nOnly the first 50 links were processed; send the rest again.` : "";

  await send(`${heading}${results.map(r => r.result).join("\n")}${more}`);
}

// Plain-language reason for a failed application
function shortError(error: string | null): string {
  if (!error) return "unknown error";
  if (/has been closed/i.test(error)) return "browser window was closed before it finished";
  if (/quota exhausted|429/i.test(error)) return "AI rate limit reached";
  if (/not confirmed|check your email/i.test(error)) return "submit clicked but not confirmed — check your email";
  if (/timeout/i.test(error)) return "a page took too long to respond";

  return (error.split("\n")[0] ?? "")
    .replace(/^(?:Error:\s*)+/i, "")
    .replace(/^Application failed:\s*/i, "")
    .slice(0, 120);
}

async function sendStats() {
  const counts = await pool.query(`
    SELECT status, ${IS_GREENHOUSE} AS gh, COUNT(*)::int AS n
    FROM applications GROUP BY 1, 2
  `);

  // n("ready_for_review") counts all platforms; gh/ext split them
  const n = (status: string, gh?: boolean) =>
    counts.rows
      .filter(r => r.status === status && (gh === undefined || r.gh === gh))
      .reduce((sum, r) => sum + Number(r.n), 0);

  const total = counts.rows.reduce((sum, r) => sum + Number(r.n), 0);

  const today = await pool.query(`
    SELECT
      COUNT(*) FILTER (WHERE (form_data->>'savedAt')::timestamptz >= date_trunc('day', NOW()))::int AS prepared,
      COUNT(*) FILTER (WHERE submitted_at >= date_trunc('day', NOW()))::int AS submitted
    FROM applications
  `);

  // Permanent history (sql/submissions.sql), not the applications table
  const submitted = await pool.query(`
    SELECT company_name, title, submitted_at
    FROM submissions
    ORDER BY submitted_at DESC LIMIT 5
  `);

  // Only Greenhouse failures are actionable here
  const failed = await pool.query(`
    SELECT id, company_name, last_error,
           COALESCE(form_data->'submission' ? 'clickedAt', FALSE) AS clicked
    FROM applications WHERE status = 'failed' AND ${IS_GREENHOUSE}
    ORDER BY updated_at DESC LIMIT 5
  `);

  const lines = [
    "📊 Application stats",
    "",
    "Greenhouse (submitted by the app):",
    `   ✅ Ready: ${n("ready_for_review", true)}   ✏️ Manual review: ${n("manual_review", true)}   👍 Approved: ${n("approved", true)}`,
    "🧩 Chrome extension (Lever):",
    `   Ready: ${n("ready_for_review", false) + n("approved", false)}   Need your input: ${n("manual_review", false)}`,
    "",
    `🎉 Submitted: ${n("submitted")}`,
    `❌ Failed: ${n("failed")}   🚫 Closed jobs: ${n("job_closed")}`,
    `⏳ Queued / in progress: ${n("queued")} / ${n("processing")}`,
    `Total: ${total}`,
    "",
    `Today: ${today.rows[0].prepared} prepared, ${today.rows[0].submitted} submitted`
  ];

  if (submitted.rows.length) {
    lines.push("", "🎉 Latest submitted:");
    for (const r of submitted.rows) {
      const date = r.submitted_at
        ? new Date(r.submitted_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })
        : "";
      lines.push(`• ${r.company_name} — ${r.title}${date ? ` (${date})` : ""}`);
    }
  }

  const keyboard: Button[][] = [];

  if (failed.rows.length) {
    lines.push("", "❌ Failed:");
    for (const r of failed.rows) {
      lines.push(`• #${r.id} ${r.company_name}: ${shortError(r.last_error)}`);
      // Never retry automatically once submit was clicked; the user
      // confirms from their email that nothing was sent
      if (!r.clicked) {
        keyboard.push([Markup.button.callback(`🔁 Retry #${r.id} ${r.company_name}`.slice(0, 60), `rq:${r.id}`)]);
      } else {
        keyboard.push([Markup.button.callback(`📭 No email: submit again #${r.id}`.slice(0, 60), `ns:${r.id}`)]);
      }
    }
  }

  keyboard.push([
    Markup.button.callback(`✅ Ready (${n("ready_for_review", true)})`, "ls:ready_for_review"),
    Markup.button.callback(`✏️ Manual (${n("manual_review", true)})`, "ls:manual_review")
  ]);

  await send(lines.join("\n"), keyboard);
}

// startWorker runs the preparation queue (used by Retry)
// Only failed runs that never clicked submit go back to the queue
async function requeueFailed(id: number) {
  return pool.query(`
    UPDATE applications
    SET status = 'queued', last_error = NULL, updated_at = NOW()
    WHERE id = $1 AND status = 'failed'
      AND NOT COALESCE(form_data->'submission' ? 'clickedAt', FALSE)
    RETURNING company_name
  `, [id]);
}

// The user confirms no confirmation email arrived: the unconfirmed
// attempt is kept in history and the application can be sent again
async function reopenNotSent(id: number) {
  return pool.query(`
    UPDATE applications
    SET status = 'approved',
        last_error = NULL,
        updated_at = NOW(),
        form_data = (form_data - 'submission') || jsonb_build_object(
          'previousSubmissions',
          COALESCE(form_data->'previousSubmissions', '[]'::jsonb) || jsonb_build_array(form_data->'submission')
        )
    WHERE id = $1 AND status = 'failed'
      AND COALESCE(form_data->'submission' ? 'clickedAt', FALSE)
    RETURNING id
  `, [id]);
}

// The user sent an extension application (Workday, Lever, company
// site) in their own browser but the thanks page was not seen: their
// word in the web UI ("I sent it") is the confirmation
async function markSentByUser(id: number) {
  return pool.query(`
    UPDATE applications
    SET status = 'submitted',
        submitted_at = NOW(),
        last_error = NULL,
        updated_at = NOW(),
        form_data = COALESCE(form_data, '{}'::jsonb) || jsonb_build_object(
          'approval', jsonb_build_object('state', 'approved', 'approvedAt', NOW(), 'via', 'user'),
          'submission', jsonb_build_object('confirmedAt', NOW(), 'via', 'user')
        )
    WHERE id = $1 AND status IN ('manual_review', 'ready_for_review', 'approved', 'failed')
    RETURNING id
  `, [id]);
}

let startWorkerRef: () => void = () => {};

// Buttons in the web UI's Applications screen. The same steps as the
// Telegram buttons; results are also sent to Telegram.
export async function applicationAction(
  action: "review" | "submit" | "retry" | "not-sent" | "sent",
  id: number
): Promise<{ ok: boolean; message: string }> {
  const [row] = await load([id]);
  if (!row) return { ok: false, message: "Application not found." };

  if (action === "retry") {
    const requeued = await requeueFailed(id);
    if (!requeued.rowCount) return { ok: false, message: "This one can't be retried." };
    startWorkerRef();
    return { ok: true, message: "Back in the queue: I'll prepare it again." };
  }

  if (action === "not-sent") {
    const reopened = await reopenNotSent(id);
    return reopened.rowCount
      ? { ok: true, message: "Noted: it was not sent. You can send it again." }
      : { ok: false, message: "Not available for this application." };
  }

  if (action === "sent") {
    if (botSubmits(row)) return { ok: false, message: "The app sends this one: use Review or Send." };
    const sent = await markSentByUser(id);
    return sent.rowCount
      ? { ok: true, message: "Recorded as sent." }
      : { ok: false, message: "Not available for this application." };
  }

  if (!botSubmits(row)) return { ok: false, message: "This one is sent with the Chrome extension in your browser." };
  if (busy.has(id)) return { ok: false, message: "A browser window is already open for this application." };

  if (action === "review") {
    if (!REVIEWABLE.includes(row.status)) return { ok: false, message: `Can't review it now (${row.status}).` };
    void review(id).catch(console.error);
    return { ok: true, message: "Opening a browser window on your computer. Fix the red fields, then press \"🚀 Save & submit\"." };
  }

  if (!SUBMITTABLE.includes(row.status)) return { ok: false, message: `Not ready to send (${row.status}).` };
  queueSubmissions([id]);
  return { ok: true, message: "Sending… answers are restored and checked first. It stops if anything changed." };
}

export function registerApplicationActions(startWorker: () => void) {
  startWorkerRef = startWorker;

  bot.command("stats", async () => {
    await sendStats();
  });

  // Every submitted application, from the permanent history
  // Jobs applied to outside the app (/applied) and undoing a mistaken
  // entry (/delete). Links can follow the command, or come in the next
  // message after tapping the command in the menu.
  bot.command("applied", async ctx => {
    await handleLinkCommand("applied", ctx.message.text, text => ctx.reply(text, { reply_markup: { force_reply: true, input_field_placeholder: "Paste job links" } }));
  });

  bot.command("delete", async ctx => {
    await handleLinkCommand("delete", ctx.message.text, text => ctx.reply(text, { reply_markup: { force_reply: true, input_field_placeholder: "Paste job links" } }));
  });

  bot.command("submitted", async () => {
    const totals = await pool.query(`
      SELECT COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE submitted_at >= date_trunc('week', NOW()))::int AS this_week,
             COUNT(*) FILTER (WHERE platform = 'greenhouse')::int AS greenhouse,
             COUNT(*) FILTER (WHERE platform = 'lever')::int AS lever,
             COUNT(*) FILTER (WHERE outcome <> 'applied')::int AS replied
      FROM submissions
    `);

    const recent = await pool.query(`
      SELECT company_name, title, platform, outcome, submitted_at
      FROM submissions ORDER BY submitted_at DESC LIMIT 30
    `);

    const t = totals.rows[0];
    const outcomeIcon: Record<string, string> = { applied: "📨", interview: "📞", rejected: "✖️", offer: "🏆" };

    const lines = recent.rows.map(r => {
      const date = new Date(r.submitted_at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
      return `${outcomeIcon[r.outcome] ?? "•"} ${date} · ${r.company_name} — ${r.title} (${r.platform})`;
    });

    await send(
      `🎉 Submitted applications: ${t.total} (this week ${t.this_week})\n` +
      `Greenhouse ${t.greenhouse} · Lever ${t.lever} · replies tracked ${t.replied}\n\n` +
      (lines.length ? lines.join("\n") : "None yet.") +
      (t.total > 30 ? `\n\n…latest 30 shown. /export sends the full list.` : "\n\n/export sends the full list as a file.")
    );
  });

  // Full history as a CSV file (opens in Excel / Google Sheets)
  bot.command("export", async () => {
    const result = await pool.query(`
      SELECT submitted_at, company_name, title, platform, via, outcome, application_url
      FROM submissions ORDER BY submitted_at DESC
    `);

    const csvCell = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const header = ["submitted_at", "company", "title", "platform", "via", "outcome", "url"];
    const rows = result.rows.map(r => [
      new Date(r.submitted_at).toISOString(), r.company_name, r.title, r.platform, r.via, r.outcome, r.application_url
    ].map(csvCell).join(","));

    const csv = [header.join(","), ...rows].join("\n");
    const date = new Date().toISOString().slice(0, 10);

    await bot.telegram.sendDocument(
      chatId(),
      { source: Buffer.from(csv, "utf8"), filename: `submitted-applications-${date}.csv` },
      { caption: `📎 ${result.rows.length} submitted applications` }
    );
  });

  bot.action(/^ls:(ready_for_review|manual_review)$/, async ctx => {
    await ctx.answerCbQuery();

    const status = ctx.match[1]!;
    const result = await pool.query(
      `SELECT id FROM applications WHERE status = $1 AND ${IS_GREENHOUSE} ORDER BY updated_at DESC LIMIT 10`,
      [status]
    );

    const heading = status === "ready_for_review"
      ? "✅ Ready for review (latest 10):"
      : "✏️ Manual review (latest 10):";

    await sendApplicationList(result.rows.map(r => Number(r.id)), heading);
  });

  bot.action(/^rq:(\d+)$/, async ctx => {
    const id = Number(ctx.match[1]);

    // Only failed runs that never clicked submit go back to the queue
    const requeued = await requeueFailed(id);

    if (!requeued.rowCount) {
      await ctx.answerCbQuery("Cannot retry this one.");
      return;
    }

    await ctx.answerCbQuery("Queued again");
    await send(`🔁 ${requeued.rows[0].company_name} (#${id}) is back in the queue.`);
    startWorker();
  });

  // The user confirms no confirmation email arrived, so the earlier
  // unconfirmed attempt did not go through. The attempt is kept in
  // history and the application can be submitted again.
  bot.action(/^ns:(\d+)$/, async ctx => {
    const id = Number(ctx.match[1]);

    const reopened = await reopenNotSent(id);

    if (!reopened.rowCount) {
      await ctx.answerCbQuery("Not available for this application.");
      return;
    }

    await ctx.answerCbQuery("Ready to submit again");

    const [row] = await load([id]);

    if (row) {
      await send(`📭 Noted: ${row.company_name} (#${id}) was not sent. You can submit it again.`, [buttonsFor(row)]);
    }
  });

  bot.command("prepared", async ctx => {
    const result = await pool.query(`
      SELECT id FROM applications
      WHERE status = ANY($1::text[]) AND ${IS_GREENHOUSE}
      ORDER BY updated_at DESC LIMIT 10
    `, [REVIEWABLE]);

    await sendApplicationList(result.rows.map(r => Number(r.id)), "📋 Prepared applications (latest 10):");
  });

  bot.action(/^rv:(\d+)$/, async ctx => {
    const id = Number(ctx.match[1]);

    if (busy.has(id)) {
      await ctx.answerCbQuery("A browser is already open for this application.");
      return;
    }

    await ctx.answerCbQuery("Opening browser…");

    // Runs in the background so the bot keeps responding
    void review(id).catch(console.error);
  });

  bot.action(/^sb:(\d+)$/, async ctx => {
    const id = Number(ctx.match[1]);
    const [row] = await load([id]);

    await ctx.answerCbQuery();

    if (row && !botSubmits(row)) {
      await send(`#${id} ${row.company_name} is submitted with the Chrome extension in your own browser.`);
      return;
    }

    if (!row || !SUBMITTABLE.includes(row.status)) {
      await send(`#${id} is not ready to submit (status: ${row?.status ?? "missing"}).`);
      return;
    }

    await send(
      `Submit this application?\n\n${describe(row)}\n\n` +
      "Answers will be restored and checked first. " +
      "It stops if anything changed or a CAPTCHA appears.",
      [[
        Markup.button.callback("✅ Yes, submit", `sy:${id}`),
        Markup.button.callback("Cancel", "sx")
      ]]
    );
  });

  bot.action(/^sa:([0-9a-f]+)$/, async ctx => {
    const token = ctx.match[1]!;
    const ids = batches.get(token);

    await ctx.answerCbQuery();

    if (!ids) {
      await send("This button expired. Use /prepared for a fresh list.");
      return;
    }

    const rows = await load(ids);

    await send(
      `Submit ${rows.length} applications?\n\n${rows.map(describe).join("\n")}`,
      [[
        Markup.button.callback(`✅ Yes, submit ${rows.length}`, `sya:${token}`),
        Markup.button.callback("Cancel", "sx")
      ]]
    );
  });

  bot.action(/^sy:(\d+)$/, async ctx => {
    await ctx.answerCbQuery("Submitting…");
    await ctx.editMessageReplyMarkup(undefined).catch(() => {});
    queueSubmissions([Number(ctx.match[1])]);
  });

  bot.action(/^sya:([0-9a-f]+)$/, async ctx => {
    const token = ctx.match[1]!;
    const ids = batches.get(token);

    await ctx.answerCbQuery(ids ? "Submitting…" : "Expired");
    await ctx.editMessageReplyMarkup(undefined).catch(() => {});

    if (!ids) return;

    batches.delete(token);
    queueSubmissions(ids);
  });

  bot.action("sx", async ctx => {
    await ctx.answerCbQuery("Cancelled");
    await ctx.editMessageText("Cancelled.").catch(() => {});
  });

  // Plain messages. Registered last so commands are handled first.
  // Links: the follow-up to /applied or /delete. Otherwise: an email
  // verification code (a reply to the prompt, or any plain message
  // while exactly one code is pending).
  bot.on("text", async (ctx, next) => {
    const text = ctx.message.text.trim();

    if (text.startsWith("/")) return next();

    if (/https?:\/\/\S+/.test(text)) {
      const kind = awaitingLinks && Date.now() < awaitingLinks.until ? awaitingLinks.kind : null;

      if (kind) {
        awaitingLinks = null;
        await handleLinkCommand(kind, text, reply => ctx.reply(reply));
      } else {
        await ctx.reply("To record these as jobs you already applied to, tap /applied and paste them (or send /applied followed by the links).");
      }
      return;
    }

    if (!pendingCount()) return next();

    const key = applicationForTelegramReply(ctx.message.reply_to_message?.message_id);

    if (key === undefined) {
      await ctx.reply("Several codes are pending. Reply directly to the right request.");
      return;
    }

    if (giveCode(key, text) === "bad") {
      await ctx.reply("That doesn't look like a code. Send just the characters from the email.");
      return;
    }

    await ctx.reply("✅ Code received, submitting…");
  });
}
