import { isPaused } from "../services/pause.js";
import { claimNextApplication, updateApplicationStatus } from "../database/applicationRepository.js";
import { pool } from "../database/connection.js";
import { bot } from "../telegram/bot.js";
import { runApplication } from "./runApplication.js";
import { sendApplicationList, autoSubmitReady } from "../telegram/applicationActions.js";

let running = false;
let requested = false;

// True while a batch is being prepared
export const workerRunning = () => running;
const stages = new Set(["Opening application", "Filling profile and documents", "Extracting questions", "Loading saved answers", "Generating AI answers", "Filling and verifying answers", "Saving application"]);
const chatId = () => Number(process.env.TELEGRAM_CHAT_ID);

// How many applications run at once (default 1: a daily batch is
// small and mostly waits for AI). Each one is a separate
// process with its own browser (~300-500 MB RAM).
export function maxParallel(): number {
  const value = Number(process.env.MAX_PARALLEL);
  return Number.isInteger(value) && value >= 1 && value <= 10 ? value : 1;
}

// Keeps up to `limit` jobs running: starts new ones while there is
// a free slot, then waits for any one to finish and refills.
export async function runInParallel<T>(
  limit: number,
  next: () => Promise<T | null>,
  work: (item: T) => Promise<void>
): Promise<void> {
  const runs = new Set<Promise<void>>();
  while (true) {
    while (runs.size < limit) {
      const item = await next();
      if (!item) break;
      const run: Promise<void> = work(item)
        .catch(error => console.error("Parallel run failed:", error))
        .finally(() => { runs.delete(run); });
      runs.add(run);
    }
    if (!runs.size) return;
    await Promise.race(runs);
  }
}

type Result = { id: number; company: string; status: string; filled: number; required: number };
type Active = { company: string; stage: string };

function summary(results: Map<string, Result>): string {
  const all = [...results.values()];
  const count = (status: string) => all.filter(r => r.status === status).length;
  return `Processed: ${all.length}\n✅ Ready: ${count("ready_for_review")}\n✏️ Manual review: ${count("manual_review")}\n❌ Failed: ${count("failed")}\n🚫 Closed: ${count("job_closed")}`;
}

function runningList(active: Map<string, Active>): string {
  return [...active.values()].map(a => `• ${a.company}: ${a.stage}…`).join("\n");
}

export async function runWorker() {
  if (running) { requested = true; return; }
  running = true;
  const limit = maxParallel();
  const results = new Map<string, Result>();
  const active = new Map<string, Active>();
  let messageId: number | undefined;
  let lastEdit = 0;
  let previousText = "";
  let edits = Promise.resolve();
  // Serialize edits and throttle intermediate stages. Telegram outages never stop the worker.
  function update(text: string, force = false): Promise<void> {
    if (!force && Date.now() - lastEdit < 1200) return edits;
    lastEdit = Date.now();
    edits = edits.then(async () => {
      if (text === previousText) return;
      try {
        if (messageId === undefined) {
          const msg = await bot.telegram.sendMessage(chatId(), text, { link_preview_options: { is_disabled: true } });
          messageId = msg.message_id;
        } else {
          await bot.telegram.editMessageText(chatId(), messageId, undefined, text, { link_preview_options: { is_disabled: true } });
        }
        previousText = text;
      } catch (error) { console.log("Progress notification failed:", error instanceof Error ? error.message : error); }
    });
    return edits;
  }
  // One message shows every running application and the totals
  const progress = (force = false) => update(
    `⚙️ Processing ${active.size} of up to ${limit} at once\n\n${runningList(active)}\n\n${summary(results)}`, force
  );

  async function processOne(app: { id: number; company_name: string; application_url: string }) {
    const url = app.application_url;
    active.set(url, { company: app.company_name, stage: "Opening application" });
    void progress(true);
    try {
      await runApplication(url, "--batch", stage => {
        const entry = active.get(url);
        if (entry && stages.has(stage)) { entry.stage = stage; void progress(); }
      });
      // A clean exit must actually save a terminal processing status.
      const saved = await pool.query("SELECT status FROM applications WHERE application_url = $1", [url]);
      if (!saved.rows[0] || saved.rows[0].status === "processing") throw new Error("Application exited without saving its result");
    } catch (error) {
      await updateApplicationStatus(url, "failed", String(error).slice(0, 8000));
    }
    const result = await pool.query("SELECT status, form_data FROM applications WHERE application_url = $1", [url]);
    const row = result.rows[0];
    const validation = row?.form_data?.validation;
    results.set(url, { id: Number(app.id), company: app.company_name, status: row?.status || "failed", filled: Number(validation?.filled || 0), required: Number(validation?.required || 0) });
    active.delete(url);
    void progress(true);
  }

  try {
    do {
      requested = false;
      // Claims use FOR UPDATE SKIP LOCKED, so no application is
      // taken twice, even by parallel runs.
      // Paused: nothing new is taken (the current one finishes)
      await runInParallel(limit, async () => (await isPaused()) ? null : claimNextApplication(), processOne);
      if (results.size) {
        const labels: Record<string, string> = { ready_for_review: "✅", manual_review: "✏️", failed: "❌", job_closed: "🚫" };
        const details = [...results.values()].map(r => `${labels[r.status] || "•"} ${r.company}${r.required ? ` — ${r.filled}/${r.required}` : ""}`).join("\n");
        await update(`🏁 Queue processed\n\n${summary(results)}\n\n${details.slice(0, 2400)}`, true);
        // Verified Greenhouse applications go to auto-submit (standing
        // approval in the profile); the rest get review/submit buttons
        const ids = [...results.values()].map(r => r.id);
        let auto: number[] = [];
        try { auto = await autoSubmitReady(ids); }
        catch (error) { console.log("Auto-submit failed to start:", error instanceof Error ? error.message : error); }
        const rest = ids.filter(id => !auto.includes(id));
        const heading = auto.length
          ? `🤖 ${auto.length} Greenhouse application(s) will be sent in 10 minutes (Cancel on Today in the app).\n\nThe rest:`
          : "Choose what to do next:";
        try { if (rest.length) await sendApplicationList(rest, heading); }
        catch (error) { console.log("Could not send batch actions:", error instanceof Error ? error.message : error); }
      }
    } while (requested);
  } finally { running = false; }
}
