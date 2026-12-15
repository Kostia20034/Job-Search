import { pool } from "../database/connection.js";
import { runApplication } from "../auto_apply/runApplication.js";
import { platformFor } from "../auto_apply/platforms.js";
import { loadProfile } from "../auto_apply/profile.js";
import { isPaused } from "./pause.js";
import { SEND_DELAY_MINUTES, waitingToSend } from "../database/sendQueue.js";
import { gmailConnected, waitForEmailCode, greenhouseCodeFor } from "./gmailCodes.js";
import { waitForCode } from "./codeRequests.js";
import { isDemoAccount, DEMO_REFUSED } from "../config/account.js";
import { notify } from "./notify.js";

// What the app does with a prepared application when the user presses a
// button in the web UI (Review, Send, Try again, "I sent it", "Not
// sent"), and the Greenhouse applications it sends by itself (auto-send
// and the 10-minute send queue).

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

const REVIEWABLE = ["ready_for_review", "manual_review", "approved"];

// SQL condition for applications the app submits itself (Greenhouse);
// matches the hosts in auto_apply/platforms.ts
const IS_GREENHOUSE = "(application_url ILIKE 'https://%greenhouse.io/%')";
const SUBMITTABLE = ["ready_for_review", "approved"];

// Applications with an open browser in this bot process
const busy = new Set<number>();

// True while a review or sending window is open
export const browserWindowsOpen = () => busy.size > 0;

// Automatic sends (the send queue) run one at a time
let submissions: Promise<unknown> = Promise.resolve();

// Sends run side by side, each in its own window, up to SEND_PARALLEL
// (default 3) at once
function sendParallel(): number {
  const value = Number(process.env.SEND_PARALLEL);
  return Number.isInteger(value) && value >= 1 && value <= 5 ? value : 3;
}
let sending = 0;
const waitingSends: (() => void)[] = [];
async function withSendSlot<T>(work: () => Promise<T>): Promise<T> {
  // A finished send hands its slot straight to the next one
  if (sending >= sendParallel()) await new Promise<void>(resolve => waitingSends.push(resolve));
  else sending++;
  try {
    return await work();
  } finally {
    const next = waitingSends.shift();
    if (next) next();
    else sending--;
  }
}

// With Gmail connected the code is read from it first; otherwise the
// user types it in the app's code box
async function codeFromGmail(company: string): Promise<string | null> {
  if (!gmailConnected()) return null;
  try {
    // The email is sent when submit is clicked, shortly before
    // the code prompt is detected
    return await waitForEmailCode(greenhouseCodeFor(company), Date.now() - 2 * 60 * 1000);
  } catch (error) {
    console.error("Gmail code lookup failed:", String(error));
    return null;
  }
}

async function askForCode(id: number, company: string, attempt: "first" | "retry"): Promise<string | null> {
  const fromGmail = await codeFromGmail(company);
  if (fromGmail) return fromGmail;

  // The app's code box shows it at once
  const waiting = waitForCode(id, company, attempt === "retry");
  void notify("code", `${company} needs a verification code`, "Open the app on your PC and paste the code from the email (10 minutes).");
  const code = await waiting;
  if (!code) console.log(`No code received for #${id}; submission stopped.`);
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

// A visible window: the user fixes the red fields, then "Save & submit"
async function review(id: number) {
  const [row] = await load([id]);
  if (!row || !REVIEWABLE.includes(row.status)) return;
  busy.add(id);
  try {
    await runApplication(row.application_url, "--review", undefined, submitOptions(id, row.company_name))
      .finally(() => releaseCrashedSubmission(id));
  } catch (error) {
    console.error("Review failed:", error);
  } finally {
    busy.delete(id);
  }
}

// via: "button" (the user's Send button in the app), "auto" (standing
// approval) or "choice" (Manual's Apply)
async function submitOne(id: number, via: "button" | "auto" | "choice" = "button"): Promise<string> {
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
      void notify("code", `${company} needs you`, `${reason}. Solve it in the browser window on your PC within 5 minutes.`);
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

// Send presses: each starts at once when a slot is free
function queueSubmissions(ids: number[]) {
  for (const id of ids) {
    void withSendSlot(() => submitOne(id))
      .catch(error => `❌ #${id}: ${String(error).slice(0, 300)}`)
      .then(message => console.log(`Send: ${message}`));
  }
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
          lines.push(await withSendSlot(() => submitOne(id, via)).catch(error => `❌ #${id}: ${String(error).slice(0, 200)}`));
        }
        const rows = await load(due.map(d => d.id));
        const sent = rows.filter(r => r.status === "submitted");
        console.log(`Send queue: ${lines.join(" | ")}`);
        if (sent.length) {
          await notify("sent", `Sent ${sent.length} application${sent.length === 1 ? "" : "s"}`,
            sent.map(r => `${r.company_name}: ${r.title}`).join("\n"));
        }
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

// The preparation queue, started again by Retry
export function setStartWorker(start: () => void) {
  startWorkerRef = start;
}

// Buttons in the web UI's Applications screen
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

  // The user sent it in their own browser (Greenhouse too, after "Open
  // & fill"), but the thanks page was not seen
  if (action === "sent") {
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
