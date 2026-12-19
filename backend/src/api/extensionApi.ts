import { learnTyped } from "./learnAnswers.js";
import { currentCompanyValue } from "../auto_apply/profileAnswers.js";
import http from "node:http";
import { markTabSubmitted } from "../database/manualApplications.js";
import { isPhoneHost, loadPhoneHost } from "../services/phoneAccess.js";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash, timingSafeEqual } from "node:crypto";

import { pool } from "../database/connection.js";
import { platformFor } from "../auto_apply/platforms.js";
import { loadProfile } from "../auto_apply/profile.js";
import { openApplicationFor } from "../database/manualApplications.js";
import {
  isWorkdayUrl,
  workdayAnswers,
  workdayAccount,
  workdayProfile,
  nextWorkdayJobs,
  workdayVerificationLinkFor,
  workdayAutoSubmit,
  type ExtensionQuestion
} from "./workday.js";
import { pageAnswers, markPageSubmitted, isFillable, pageUrl, type PageRef } from "./pageApplications.js";
import { todayJobs } from "./todayJobs.js";
import { greenhouseFillData, greenhouseApplicationId } from "./greenhouseExtension.js";
import { handleUiApi, serveUi } from "./uiApi.js";
import { saveFillReport } from "../database/fillReports.js";
import { recordFieldIssues, hostOf, type FieldIssue } from "../database/fieldIssues.js";

// Local API for the Chrome extension. Listens on 127.0.0.1 only and
// requires the EXTENSION_TOKEN from .env on every request.
// Greenhouse is submitted by the app itself; the extension fills
// other platforms in the user's own Chrome, and the user submits.

const OPEN_STATUSES = ["ready_for_review", "approved", "manual_review"];

type Answer = { id: string; label: string; type: string; value: string | null; status?: string };

function authorized(req: http.IncomingMessage, token: string): boolean {
  const given = Buffer.from(String(req.headers["x-job-hunter-token"] ?? ""));
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function json(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

// Applications the extension handles: not Greenhouse, still open.
// Workday ones are opened as plain tabs; the Workday script fills
// each step as it appears.
async function listOpen() {
  const result = await pool.query(`
    SELECT id, company_name, title, application_url, status,
           form_data->'validation' AS validation
    FROM applications
    WHERE status = ANY($1::text[])
    ORDER BY (status = 'manual_review'), updated_at DESC
  `, [OPEN_STATUSES]);

  return result.rows
    .filter(row => {
      const platform = platformFor(row.application_url);
      return platform ? platform.name !== "greenhouse" : isWorkdayUrl(row.application_url);
    })
    .map(row => ({
      id: Number(row.id),
      platform: isWorkdayUrl(row.application_url) ? "workday" : platformFor(row.application_url)!.name,
      url: row.application_url as string,
      company: row.company_name,
      title: row.title,
      status: row.status,
      filled: Number(row.validation?.filled ?? 0),
      required: Number(row.validation?.required ?? 0)
    }));
}

// Everything the extension needs to fill one form
async function applicationData(id: number) {
  const result = await pool.query(
    "SELECT id, company_name, title, application_url, status, form_data FROM applications WHERE id = $1",
    [id]
  );

  const row = result.rows[0];
  const platform = row ? platformFor(row.application_url) : null;

  if (!row || !platform || platform.name === "greenhouse" || !OPEN_STATUSES.includes(row.status)) {
    return null;
  }

  const profile = await loadProfile();
  const p = profile.personal;
  const v = profile.voluntaryIdentification;

  const link = (value: string) =>
    value && !/^https?:\/\//i.test(value) ? `https://${value}` : value;

  const answers: Answer[] = Array.isArray(row.form_data?.answers) ? row.form_data.answers : [];

  return {
    id: Number(row.id),
    company: row.company_name,
    title: row.title,
    platform: platform.name,
    url: platform.applyUrl(row.application_url),
    contact: {
      name: `${p.firstName} ${p.lastName}`,
      email: p.email,
      phone: p.phone,
      city: profile.address.city,
      stateCode: profile.address.stateCode,
      currentCompany: currentCompanyValue(profile),
      linkedin: link(profile.links.linkedin),
      github: link(profile.links.github)
    },
    // Disability is left to the user (it requires a signature)
    eeo: { gender: v.gender, race: v.race, veteran: v.veteranStatus },
    answers: answers
      .filter(a => a.status !== "needs_user_input" && typeof a.value === "string" && a.value.trim())
      .map(a => ({ id: a.id, label: a.label, type: a.type, value: a.value })),
    overrides: Array.isArray(row.form_data?.standardOverrides) ? row.form_data.standardOverrides : []
  };
}

// The user submitted in their own browser and the thanks page showed
// via: "extension" (the user clicked Submit) or "auto" (the extension
// clicked it under the standing approval, Workday)
async function markSubmitted(id: number, confirmationUrl: string, via: "extension" | "auto" | "choice" = "extension"): Promise<boolean> {
  const result = await pool.query(`
    UPDATE applications
    SET status = 'submitted',
        submitted_at = NOW(),
        last_error = NULL,
        updated_at = NOW(),
        form_data = form_data || jsonb_build_object(
          'approval', jsonb_build_object('state', 'approved', 'approvedAt', NOW(), 'via', $3::text),
          'submission', jsonb_build_object('confirmedAt', NOW(), 'confirmationUrl', $2::text, 'via', $3::text)
        )
    WHERE id = $1 AND status <> 'submitted' AND status <> 'job_closed'
  `, [id, confirmationUrl.slice(0, 500), via]);

  return result.rowCount === 1;
}

// Required fields the extension left empty (labels and options only)
function emptyRequired(
  fields: { label: string; type: string; required: boolean; empty: boolean; options?: string[] }[],
  platform: string,
  url: string
): FieldIssue[] {
  return fields
    .filter(f => f.required && f.empty && typeof f.label === "string")
    .map(f => ({
      platform, host: hostOf(url), label: f.label, type: String(f.type),
      options: Array.isArray(f.options) ? f.options.map(String) : [], reason: "empty_after_fill"
    }));
}

async function readBody(req: http.IncomingMessage): Promise<unknown> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    // Workday steps send their questions with all options
    if (body.length > 300000) throw new Error("Body too large");
  }
  return body ? JSON.parse(body) : {};
}

// The tab facts the extension sends, checked
function refOf(ref: unknown): PageRef {
  const r = (ref && typeof ref === "object" ? ref : {}) as Record<string, unknown>;
  return {
    jobUrl: typeof r.jobUrl === "string" && /^https:\/\//.test(r.jobUrl) ? r.jobUrl : null,
    tabKey: typeof r.tabKey === "string" ? r.tabKey : null
  };
}

export function startExtensionApi(): void {
  const token = process.env.EXTENSION_TOKEN;
  const port = Number(process.env.EXTENSION_API_PORT || 4317);

  if (!token || token.length < 24) {
    console.log("Extension API disabled: set EXTENSION_TOKEN (24+ characters) in .env");
    return;
  }

  // What the phone view may use (ui/src/Phone.tsx)
  const PHONE_ROUTES = new Set([
    "GET /api/ui/notifications",
    "GET /api/ui/push/key", "POST /api/ui/push/subscribe", "POST /api/ui/push/unsubscribe"
  ]);

  const server = http.createServer(async (req, res) => {
    try {
      // Only this PC's own addresses (blocks DNS-rebinding pages), and
      // the PC's private Tailscale name once phone access is on
      const host = String(req.headers.host ?? "");
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}` && !isPhoneHost(host)) return json(res, 403, { error: "Forbidden" });

      const url = new URL(req.url ?? "/", "http://127.0.0.1");

      // The web UI's files (no data in them); its data needs the token
      if (req.method === "GET" && !url.pathname.startsWith("/api/")) return await serveUi(res, url.pathname);

      if (!authorized(req, token)) return json(res, 401, { error: "Unauthorized" });

      // The phone gets notifications only, never the full app
      // or the extension's routes
      if (isPhoneHost(host) && !PHONE_ROUTES.has(`${req.method} ${url.pathname}`)) {
        return json(res, 403, { error: "Not on the phone: open the app on your PC" });
      }

      if (await handleUiApi(req, res, url, json)) return;

      const match = url.pathname.match(/^\/api\/applications\/(\d+)(\/submitted)?$/);

      if (req.method === "GET" && url.pathname === "/api/open") {
        return json(res, 200, await listOpen());
      }

      if (req.method === "GET" && match && !match[2]) {
        const data = await applicationData(Number(match[1]));
        return data ? json(res, 200, data) : json(res, 404, { error: "Not available" });
      }

      if (req.method === "POST" && match?.[2]) {
        const body = await readBody(req) as { confirmationUrl?: string };
        const ok = await markSubmitted(Number(match[1]), String(body.confirmationUrl ?? ""));
        return json(res, ok ? 200 : 409, { ok });
      }

      // Thanks page of a tab the extension did not open: found by its link
      if (req.method === "POST" && url.pathname === "/api/applications/submitted") {
        const body = await readBody(req) as { confirmationUrl?: string; auto?: boolean };
        const confirmationUrl = String(body.confirmationUrl ?? "");
        const platform = platformFor(confirmationUrl);
        const id = (platform && platform.name !== "greenhouse") || isWorkdayUrl(confirmationUrl)
          ? await openApplicationFor(confirmationUrl)
          : null;
        // Confirmation consumes no new permission, even at the daily cap.
        let via: "extension" | "auto" | "choice" = "extension";
        if (id !== null && body.auto === true && isWorkdayUrl(confirmationUrl)) {
          const result = await pool.query(
            "SELECT form_data->'workdaySend'->>'via' AS via FROM applications WHERE id = $1", [id]);
          const saved = result.rows[0]?.via;
          if (saved === "auto" || saved === "choice") via = saved;
        }
        const ok = id !== null && await markSubmitted(id, confirmationUrl, via);
        return json(res, ok ? 200 : 404, { ok, id });
      }

      // Workday: answers for the questions of the current step
      if (req.method === "POST" && url.pathname === "/api/workday/answers") {
        const body = await readBody(req) as { url?: string; title?: string; questions?: ExtensionQuestion[] };
        const pageUrl = String(body.url ?? "");
        if (!isWorkdayUrl(pageUrl) || !Array.isArray(body.questions)) {
          return json(res, 400, { error: "Workday page URL and questions required" });
        }
        return json(res, 200, await workdayAnswers(pageUrl, String(body.title ?? ""), body.questions));
      }

      // Workday: sign-in details for one company site
      if (req.method === "GET" && url.pathname === "/api/workday/account") {
        return json(res, 200, await workdayAccount(String(url.searchParams.get("host") ?? "").toLowerCase()));
      }

      // Today's jobs to apply to through the extension
      if (req.method === "GET" && url.pathname === "/api/jobs/today") {
        return json(res, 200, await todayJobs(10));
      }

      // Any company site ("Fill this page"): answers for its questions
      if (req.method === "POST" && url.pathname === "/api/page/answers") {
        const body = await readBody(req) as { url?: string; title?: string; questions?: ExtensionQuestion[]; ref?: PageRef };
        if (!Array.isArray(body.questions)) return json(res, 400, { error: "Questions required" });
        return json(res, 200, await pageAnswers(pageUrl(String(body.url ?? ""), refOf(body.ref)), String(body.title ?? ""), body.questions));
      }

      // Answers the user typed into fields the extension left empty
      if (req.method === "POST" && url.pathname === "/api/learn") {
        const body = await readBody(req) as { url?: string; answers?: unknown };
        const pageUrl = String(body.url ?? "");
        if (!/^https:\/\//.test(pageUrl)) return json(res, 400, { error: "Page URL required" });
        const platform = isWorkdayUrl(pageUrl) ? "workday" : /lever\.co/i.test(pageUrl) ? "lever" : "site";
        return json(res, 200, await learnTyped(pageUrl, platform, body.answers));
      }

      // Any company site: field structure after filling (no values)
      if (req.method === "POST" && url.pathname === "/api/page/log") {
        const body = await readBody(req) as {
          url?: string; fields?: { label: string; type: string; required: boolean; empty: boolean }[]; ref?: PageRef;
        };
        const pageAddress = pageUrl(String(body.url ?? ""), refOf(body.ref));
        if (!isFillable(pageAddress) || !Array.isArray(body.fields)) return json(res, 400, { error: "Bad log" });
        await recordFieldIssues(emptyRequired(body.fields, "site", pageAddress));
        console.log(
          `Page fields ${new URL(String(body.url)).hostname}: ` +
          body.fields.slice(0, 80).map(f =>
            `${f.empty ? (f.required ? "❌" : "◻") : "✅"} ${String(f.label).slice(0, 60)} (${String(f.type)})`
          ).join("; ")
        );
        return json(res, 200, { ok: true });
      }

      // What was filled, missed or not seen on a form (no answers)
      if (req.method === "POST" && url.pathname === "/api/page/report") {
        const body = await readBody(req) as Record<string, unknown>;
        const ok = await saveFillReport(String(body.url ?? ""), body);
        return json(res, ok ? 200 : 400, ok ? { ok } : { error: "Bad report" });
      }

      // "A field was missed? Save this form": how the form is built, for
      // fixing it (no answers; logs/ is never in git)
      if (req.method === "POST" && url.pathname === "/api/page/structure") {
        const body = await readBody(req) as { url?: string; structure?: unknown; fields?: unknown };
        const host = new URL(String(body.url)).hostname.replace(/[^a-z0-9.-]/gi, "");
        if (typeof body.structure !== "string" || !host) return json(res, 400, { error: "Bad form" });
        const fields = Array.isArray(body.fields) ? body.fields.map(String) : [];
        const folder = path.resolve("logs", "forms");
        await mkdir(folder, { recursive: true });
        const name = `${host}-${new Date().toISOString().replace(/[:.]/g, "-")}.txt`;
        await writeFile(path.join(folder, name), `${String(body.url).split(/[?#]/)[0]}\n\nFields the app sees:\n${fields.join("\n")}\n\n${body.structure}`, "utf8");
        console.log(`Form saved for fixing: logs/forms/${name}`);
        return json(res, 200, { ok: true });
      }

      // Popup "I submitted this": the job in the current tab, any site
      if (req.method === "POST" && url.pathname === "/api/tab/submitted") {
        const body = await readBody(req) as { url?: string; applicationId?: unknown; jobUrl?: unknown; tabKey?: unknown; info?: unknown };
        // Company and title read from the page: plain short text only
        const info = (body.info ?? {}) as Record<string, unknown>;
        const short = (v: unknown) => typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 120) || null : null;
        const jobUrl = typeof body.jobUrl === "string" && /^https:\/\//.test(body.jobUrl) ? body.jobUrl : null;
        const tabUrl = String(body.url ?? "");
        return json(res, 200, await markTabSubmitted(tabUrl, {
          applicationId: Number.isInteger(body.applicationId) ? Number(body.applicationId) : null,
          // The address the tab was filled under: the job remembered for
          // it, or the tab's own id when no address names the job (pageUrl)
          jobUrl: pageUrl(jobUrl ?? tabUrl, refOf({ tabKey: body.tabKey }))
        }, { company: short(info.company), title: short(info.title) }));
      }

      // Any company site: the user submitted it ("I submitted this")
      if (req.method === "POST" && url.pathname === "/api/page/submitted") {
        const body = await readBody(req) as { url?: string; ref?: PageRef };
        return json(res, 200, await markPageSubmitted(pageUrl(String(body.url ?? ""), refOf(body.ref))));
      }

      // Workday: may the extension click Submit on this job?
      if ((req.method === "GET" || req.method === "POST") && url.pathname === "/api/workday/auto-submit") {
        const pageUrl = String(url.searchParams.get("url") ?? "");
        if (!isWorkdayUrl(pageUrl)) return json(res, 400, { error: "Workday URL required" });
        // Older extensions use a single GET without preview before clicking.
        const preview = req.method === "GET" && url.searchParams.get("preview") === "1";
        return json(res, 200, await workdayAutoSubmit(pageUrl, preview));
      }

      // Workday: field structure of a step, for fixing the script
      // (labels and types only; the extension never sends values)
      if (req.method === "POST" && url.pathname === "/api/workday/log") {
        const body = await readBody(req) as {
          url?: string; step?: string;
          fields?: { label: string; type: string; required: boolean; empty: boolean; options: string[] }[];
        };
        if (!isWorkdayUrl(String(body.url ?? "")) || !Array.isArray(body.fields)) return json(res, 400, { error: "Bad log" });
        await recordFieldIssues(emptyRequired(body.fields, "workday", String(body.url)));
        // The first report of each step per job, for "Form filling"
        const step = String(body.step ?? "");
        if (!step.startsWith("options of")) {
          const id = createHash("sha256").update(`${String(body.url).split(/[?#]/)[0]}|${step}`).digest("hex").slice(0, 32);
          await saveFillReport(String(body.url), {
            id, fields: body.fields.map(f => ({ label: f.label, type: f.type, required: f.required, outcome: f.empty ? "empty" : "filled" }))
          }, true).catch(error => console.log("Fill report not saved:", error.message));
        }
        console.log(
          `Workday page ${new URL(String(body.url)).hostname} [${String(body.step ?? "").slice(0, 40)}]: ` +
          body.fields.slice(0, 60).map(f =>
            `${f.empty ? (f.required ? "❌" : "◻") : "✅"} ${String(f.label).slice(0, 60)} (${String(f.type)}` +
            `${Array.isArray(f.options) && f.options.length ? `: ${f.options.slice(0, 6).map(o => String(o).slice(0, 40)).join(" / ")}` : ""})`
          ).join("; ")
        );
        return json(res, 200, { ok: true });
      }

      // Workday: verification link from the admin's Gmail
      if (req.method === "GET" && url.pathname === "/api/workday/verify-link") {
        return json(res, 200, await workdayVerificationLinkFor(
          String(url.searchParams.get("host") ?? "").toLowerCase(),
          Number(url.searchParams.get("since"))
        ));
      }

      // Workday: contact details for "My Information"
      if (req.method === "GET" && url.pathname === "/api/workday/profile") {
        return json(res, 200, await workdayProfile());
      }

      // Workday: next jobs to apply to (creates their applications)
      if (req.method === "POST" && url.pathname === "/api/workday/next") {
        return json(res, 200, await nextWorkdayJobs(Number(url.searchParams.get("limit") ?? 5)));
      }

      // Greenhouse form in the user's browser: what the app prepared
      if (req.method === "GET" && url.pathname === "/api/greenhouse/data") {
        const data = await greenhouseFillData(String(url.searchParams.get("url") ?? ""));
        return json(res, 200, data ?? { none: true });
      }

      // Greenhouse thanked the user after their Submit
      if (req.method === "POST" && url.pathname === "/api/greenhouse/submitted") {
        const body = await readBody(req) as { url?: string };
        const formUrl = String(body.url ?? "");
        const id = await greenhouseApplicationId(formUrl);
        const ok = id !== null && await markSubmitted(id, formUrl, "extension");
        return json(res, ok ? 200 : 404, { ok, id });
      }

      if (req.method === "GET" && url.pathname === "/api/resume") {
        const file = path.resolve((await loadProfile()).documents.resume);
        const data = await readFile(file);
        res.writeHead(200, {
          "content-type": "application/pdf",
          "x-file-name": path.basename(file)
        });
        return res.end(data);
      }

      json(res, 404, { error: "Not found" });

    } catch (error) {
      console.error("Extension API error:", error instanceof Error ? error.message : error);
      json(res, 500, { error: "Server error" });
    }
  });

  server.on("error", error => console.error("Extension API could not start:", error.message));

  // Loopback only: not reachable from other machines
  void loadPhoneHost();
  server.listen(port, "127.0.0.1", () => {
    console.log(`Extension API on http://127.0.0.1:${port}`);
  });
}
