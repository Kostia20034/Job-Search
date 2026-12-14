// Live demo (Settings → "Live demo"; started by the bot, one at a time).
// Opens 1 real Greenhouse, 1 Lever and 1 company-site (Ashby) job in a
// visible browser and fills each with a made-up person (backend/demo/:
// profile.json, resume.txt, answers.json), using the same code as real
// applications. Nothing is ever submitted: the app never clicks Submit
// here, and every Submit on these pages is blocked with a banner.
// Nothing is saved: no application rows, learned answers or missed
// fields; the jobs list is only read. Progress goes to stdout as
// "LIVE_DEMO <json>" lines for the UI.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { chromium, type Page } from "playwright";
import dotenv from "dotenv";

const BACKEND = fileURLToPath(new URL("..", import.meta.url));
const DEMO_DIR = path.join(BACKEND, "demo");
const EXTENSION = path.join(BACKEND, "..", "extension");
// How long the window stays open for the audience after filling
const KEEP_OPEN_MS = 20 * 60_000;

type Answer = { label: string; value: string; source: string };
type JobState = {
  platform: "greenhouse" | "lever" | "site";
  company: string; title: string; url: string;
  state: "waiting" | "opening" | "filling" | "done" | "failed";
  filled: number; total: number; answers: Answer[]; note: string;
};

const jobs: JobState[] = [];
const report = (stage: string) => console.log(`LIVE_DEMO ${JSON.stringify({ stage, jobs })}`);

const SOURCE: Record<string, string> = { Profile: "Profile", AI: "AI draft", Reused: "Learned answer", User: "You", Agreement: "Agreement" };

// Every page: a banner, and Submit blocked (the app never clicks it;
// this stops a click from the audience too)
const GUARD = `
(() => {
  const isSubmit = el => {
    const b = el && el.closest && el.closest('button, input[type="submit"], [role="button"]');
    if (!b) return false;
    const name = (b.innerText || b.value || b.getAttribute('aria-label') || '').trim();
    return b.type === 'submit' || /^(submit|send)\\b/i.test(name);
  };
  const stop = e => {
    e.preventDefault(); e.stopImmediatePropagation();
    const bar = document.getElementById('jh-demo-bar');
    if (bar) { bar.textContent = '🛑 Demo: Submit is blocked. Nothing is sent.'; setTimeout(show, 3000); }
  };
  document.addEventListener('submit', stop, true);
  document.addEventListener('click', e => { if (isSubmit(e.target)) stop(e); }, true);
  function show() {
    let bar = document.getElementById('jh-demo-bar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'jh-demo-bar';
      bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;padding:10px 16px;font:600 14px system-ui,sans-serif;color:#fff;background:#c9761a;text-align:center;pointer-events:none';
      document.documentElement.appendChild(bar);
    }
    bar.textContent = 'DEMO · sample person "Alex Rivera" · filled automatically by AI Job Hunter · never submitted';
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show); else show();
})();
`;

async function main() {
  // Relative files (profile.json, answers.json, resume.txt) are the
  // made-up person's from here on; modules that read them are
  // imported after this line
  // Settings (database, AI keys) from backend/.env: only the profile
  // files change
  dotenv.config({ path: path.join(BACKEND, ".env"), quiet: true } as any);
  process.chdir(DEMO_DIR);

  const { pool } = await import("./database/connection.js");
  const { ELIGIBLE_JOB_SQL } = await import("./filters/eligibility.js");
  const { loadProfile } = await import("./auto_apply/profile.js");
  const { platformFor } = await import("./auto_apply/platforms.js");
  const { resolveAnswers } = await import("./auto_apply/resolveAnswers.js");
  const { mapAnswers } = await import("./auto_apply/answerMapper.js");
  const { workdayProfile } = await import("./api/workday.js");
  const { makeDemoResumePdf } = await import("./services/demoResume.js");

  const profile = await loadProfile();
  if (profile.personal.lastName !== "Rivera") throw new Error("Not the demo profile");

  const browser = await chromium.launch({ headless: false, slowMo: 40, args: ["--window-size=1280,900"] });
  try {
    // The sample resume as a PDF (made once, kept in backend/demo/)
    const resumePdf = path.resolve(profile.documents.resume);
    await makeDemoResumePdf("resume.txt", resumePdf);

    // One recent, eligible job per kind (only read; never queued)
    const pick = async (like: string) => (await pool.query(`
      SELECT j.company_name, j.title, j.application_url, j.description
      FROM jobs j
      WHERE ${ELIGIBLE_JOB_SQL} AND j.application_url ILIKE $1
        AND j.title ~* '(software|engineer|developer)'
        AND j.posted_at > NOW() - INTERVAL '30 days'
      ORDER BY j.posted_at DESC
      LIMIT 3
    `, [like])).rows;
    const candidates = {
      greenhouse: await pick("https://%greenhouse.io/%"),
      lever: await pick("https://jobs.lever.co/%"),
      site: await pick("https://jobs.ashbyhq.com/%")
    };
    for (const kind of ["greenhouse", "lever", "site"] as const) {
      const first = candidates[kind][0];
      jobs.push({
        platform: kind, company: first?.company_name ?? "", title: first?.title ?? "", url: first?.application_url ?? "",
        state: first ? "waiting" : "failed", filled: 0, total: 0, answers: [], note: first ? "" : "No recent job of this kind in the list"
      });
    }
    report("starting");

    // Sites like Ashby forbid added scripts (Content Security Policy);
    // this demo browser lets the extension's filler run anyway, as the
    // extension itself may
    const context = await browser.newContext({ bypassCSP: true, viewport: null });
    await context.addInitScript(GUARD);

    // Greenhouse and Lever: the app's own preparation steps
    async function fillByApp(job: JobState, row: any, page: Page) {
      const platform = platformFor(row.application_url)!;
      await page.goto(platform.applyUrl(row.application_url), { waitUntil: "domcontentloaded", timeout: 30000 });
      if (await platform.isClosed(page)) throw new Error("closed");
      job.state = "filling"; report(`Filling ${job.company}`);
      page.setDefaultTimeout(3000);
      const standard = await platform.fillStandard(page, profile);
      const fields = await platform.extractQuestions(page, standard);
      const { answers } = await resolveAnswers({
        fields, previous: [], profile,
        context: { company: row.company_name, appliedBefore: false },
        jobDescription: String(row.description ?? "").slice(0, 6000), mode: "batch"
      });
      await mapAnswers(page, fields, [...answers.values()], "");
      await platform.refillStandard(page, profile, standard);
      const result = await platform.verify(page);
      job.filled = result.filled; job.total = result.required;
      job.answers = [...answers.values()].filter(a => a.value).map(a => ({
        label: (fields.find(f => f.id === a.id)?.label ?? a.label ?? a.id).replace(/\s*[*✱]\s*$/, ""),
        value: Array.isArray(a.value) ? a.value.join("; ") : String(a.value), source: SOURCE[a.source] ?? a.source
      }));
      job.note = result.missing.length ? `Left for you: ${result.missing.map(m => m.label).slice(0, 4).join("; ")}` : "Every required field filled";
    }

    // Company site: the extension's own "Fill this page" script, run in
    // this browser; its messages are answered here (nothing saved)
    async function fillBySite(job: JobState, row: any, page: Page) {
      const url = /\/application\/?$/.test(row.application_url) ? row.application_url : `${row.application_url.replace(/\/$/, "")}/application`;
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForTimeout(2500);
      job.state = "filling"; report(`Filling ${job.company}`);
      const resumeData = (await readFile(resumePdf)).toString("base64");
      await page.exposeFunction("__jhDemoMessage", async (message: any) => {
        if (message?.type === "pg-profile") return workdayProfile();
        if (message?.type === "pg-resume") return { base64: resumeData, name: path.basename(resumePdf) };
        if (message?.type === "pg-answers") {
          const fields = (message.questions ?? []).slice(0, 80).map((q: any) => ({
            id: String(q.id), label: String(q.label), type: q.type, options: Array.isArray(q.options) ? q.options.map(String) : [], required: !!q.required
          }));
          const { answers } = await resolveAnswers({
            fields, previous: [], profile,
            context: { company: row.company_name, appliedBefore: false },
            jobDescription: String(row.description ?? "").slice(0, 6000), mode: "batch"
          });
          job.answers = [...answers.values()].filter(a => a.value).map(a => ({
            label: String(fields.find((f: any) => f.id === a.id)?.label ?? a.id), value: String(a.value), source: SOURCE[a.source] ?? a.source
          }));
          report(`Answering ${job.company}`);
          return { answers: [...answers.values()].map(a => ({ id: a.id, value: a.value, source: a.source })), unanswered: [] };
        }
        if (message?.type === "pg-log" && Array.isArray(message.fields)) {
          const counted = message.fields.filter((f: any) => f.type !== "file" || f.required);
          job.total = counted.filter((f: any) => f.required).length || counted.length;
          job.filled = counted.filter((f: any) => !f.empty && (f.required || !counted.some((g: any) => g.required))).length;
          return { ok: true };
        }
        // "I submitted this", learning and anything else: not in the demo
        return { ok: false, error: "Demo: not available" };
      });
      await page.addScriptTag({ content: "window.chrome = { runtime: { sendMessage: (m, cb) => window.__jhDemoMessage(m).then(cb, () => cb({ error: 'Demo error' })) } };" });
      await page.addScriptTag({ content: await readFile(path.join(EXTENSION, "common.js"), "utf8") });
      await page.addScriptTag({ content: await readFile(path.join(EXTENSION, "page-fill.js"), "utf8") });
      // The panel says "filled" when the script is done
      await page.waitForFunction(() => /filled|❌/.test(document.getElementById("jh-host")?.shadowRoot?.querySelector('[data-jh="status"]')?.textContent || ""), null, { timeout: 120000 });
      job.note = job.total && job.filled < job.total ? "Some required fields are left for you (outlined in red)" : "Every required field filled";
    }

    for (const job of jobs) {
      const rows = candidates[job.platform];
      if (!rows.length) continue;
      for (const row of rows) {
        Object.assign(job, { company: row.company_name, title: row.title, url: row.application_url, state: "opening", note: "", answers: [] });
        report(`Opening ${job.company}`);
        const page = await context.newPage();
        try {
          if (job.platform === "site") await fillBySite(job, row, page);
          else await fillByApp(job, row, page);
          job.state = "done";
          break;
        } catch (error) {
          const closed = error instanceof Error && error.message === "closed";
          job.state = "failed";
          job.note = closed ? "Job closed; trying another" : `Couldn't fill: ${String(error instanceof Error ? error.message : error).split("\n")[0]!.slice(0, 160)}`;
          await page.close().catch(() => {});
        }
      }
      report(`${job.company}: ${job.state}`);
    }

    report("done");
    // Left open for the audience; the run ends when the window closes
    await new Promise<void>(resolve => {
      browser.on("disconnected", () => resolve());
      setTimeout(resolve, KEEP_OPEN_MS);
    });
  } finally {
    await browser.close().catch(() => {});
    await pool.end().catch(() => {});
  }
}

main().catch(error => {
  console.log(`LIVE_DEMO ${JSON.stringify({ stage: "error", error: String(error instanceof Error ? error.message : error).slice(0, 300), jobs })}`);
  process.exitCode = 1;
});
