import { isPaused } from "../services/pause.js";
import { claimNextApplication, updateApplicationStatus } from "../database/applicationRepository.js";
import { pool } from "../database/connection.js";
import { runApplication } from "./runApplication.js";
import { autoSubmitReady } from "../services/applicationActions.js";
import { notify } from "../services/notify.js";
import { applicationFinished, applicationStarted, batchFinished, batchStarted } from "../services/runProgress.js";

let running = false;
let requested = false;

// True while a batch is being prepared
export const workerRunning = () => running;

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

function summary(results: Map<string, Result>): string {
  const all = [...results.values()];
  const count = (status: string) => all.filter(r => r.status === status).length;
  return `processed ${all.length}: ready ${count("ready_for_review")}, manual review ${count("manual_review")}, failed ${count("failed")}, closed ${count("job_closed")}`;
}

export async function runWorker() {
  if (running) { requested = true; return; }
  running = true;
  const limit = maxParallel();
  const results = new Map<string, Result>();
  let autoSending = 0;
  batchStarted();
  async function processOne(app: { id: number; company_name: string; application_url: string }) {
    const url = app.application_url;
    console.log(`Preparing #${app.id} ${app.company_name}`);
    applicationStarted(Number(app.id), app.company_name);
    try {
      await runApplication(url, "--batch");
      // A clean exit must actually save a terminal processing status.
      const saved = await pool.query("SELECT status FROM applications WHERE application_url = $1", [url]);
      if (!saved.rows[0] || saved.rows[0].status === "processing") throw new Error("Application exited without saving its result");
    } catch (error) {
      await updateApplicationStatus(url, "failed", String(error).slice(0, 8000));
    } finally {
      applicationFinished(Number(app.id));
    }
    const result = await pool.query("SELECT status, form_data FROM applications WHERE application_url = $1", [url]);
    const row = result.rows[0];
    const validation = row?.form_data?.validation;
    results.set(url, { id: Number(app.id), company: app.company_name, status: row?.status || "failed", filled: Number(validation?.filled || 0), required: Number(validation?.required || 0) });
  }

  try {
    do {
      requested = false;
      // Claims use FOR UPDATE SKIP LOCKED, so no application is
      // taken twice, even by parallel runs.
      // Paused: nothing new is taken (the current one finishes)
      await runInParallel(limit, async () => (await isPaused()) ? null : claimNextApplication(), processOne);
      if (results.size) {
        console.log(`Queue done: ${summary(results)}`);
        // Verified Greenhouse applications go to auto-submit (standing
        // approval in the profile); the rest wait on Applications
        const ids = [...results.values()].map(r => r.id);
        let auto: number[] = [];
        try { auto = await autoSubmitReady(ids); }
        catch (error) { console.log("Auto-submit failed to start:", error instanceof Error ? error.message : error); }
        autoSending += auto.length;
        if (auto.length) console.log(`${auto.length} Greenhouse application(s) will be sent in 10 minutes (Cancel on Today).`);
      }
    } while (requested);
  } finally {
    running = false;
    batchFinished();
  }
  // One notification when the whole batch is ready (never one per job)
  if (results.size) await notify("ready", "Your applications are ready", readyText([...results.values()], autoSending));
}

// "3 ready to send, 1 needs you." Counts only, never answers
export function readyText(results: { status: string }[], autoSending = 0): string {
  const count = (...statuses: string[]) => results.filter(r => statuses.includes(r.status)).length;
  const ready = count("ready_for_review", "approved", "submitted");
  const needYou = count("manual_review");
  const failed = count("failed");
  const closed = count("job_closed");
  return [
    autoSending ? `${autoSending} will be sent in 10 minutes (Cancel on Today).` : "",
    ready > autoSending ? `${ready - autoSending} ready to send.` : "",
    needYou ? `${needYou} need${needYou === 1 ? "s" : ""} you.` : "",
    failed ? `${failed} didn't work (Try again in Applications).` : "",
    closed ? `${closed} closed or not for you.` : ""
  ].filter(Boolean).join(" ") || "Nothing new to do.";
}
