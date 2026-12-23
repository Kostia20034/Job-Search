/*
 * Finding answers from companies
 *
 * In plain words: looks through the user's email for replies to applications and sorts them:
 * received, test, interview, rejection or offer. The emails themselves are never saved.
 */

import { pool } from "../database/connection.js";
import { accessToken, get, emailContent, gmailConnected, GmailQuotaError, type Part } from "./gmailCodes.js";
import { notify } from "./notify.js";

// Read-only, and only with Gmail connected: finds company replies to
// submitted applications in the user's Gmail and classifies them. Only the
// label and date are kept (and for a test, its deadline); email
// content, subjects and links are never stored or logged.

// What a company's email can mean
export type Outcome =
  "confirmation" | "next_step" | "assessment" | "interview" | "rejected" | "offer" | "unknown";

// Bump when RULES or the search change: the next check reads every
// email again (from the first submission) and corrects stored labels
const RULES_VERSION = 4;

// One reply, as it is remembered
export type Reply = {
  messageId: string;
  receivedAt: Date;
  senderDomain: string;
  // Company named in the sender ("Zebra Technologies Talent
  // Acquisition" -> "Zebra Technologies"), for replies to jobs the
  // user applied to outside the app
  senderCompany: string;
  submission: { id: number; company: string; title: string; submittedAt: Date } | null;
  // An extension application not recorded as sent (the thanks page
  // was not seen) that this email is about
  pendingApplicationId: number | null;
  outcome: Outcome;
  // Tests only: the last day to take it, when the email says
  deadline: Date | null;
};

// One application that was sent
type Submission = { id: number; company_name: string; title: string; submitted_at: Date; via: string | null };

// Sites that send mail for many companies: the company is found in
// the sender name, subject or text instead of the domain
const ATS_DOMAINS =
  /greenhouse|lever\.co|workday|ashbyhq|icims|smartrecruiters|jobvite|taleo|successfactors|myworkday|hire\.|bamboohr|workable|eightfold|avature|phenom|oracle|joinhandshake/i;

// Strongest first: an email with an interview invite that also says
// "thank you for applying" is an interview
const RULES: [Outcome, RegExp][] = [
  [
    "offer",
    /\b(?:pleased|happy|excited|delighted|thrilled) to (?:extend|offer you)|offer letter|extend (?:you )?an offer|offer of (?:employment|internship)|congratulations[^.!?]{0,80}\b(?:offer|accepted|selected for (?:the|our|this) (?:position|role|internship|program))|welcome (?:aboard|to the team)|accepted (?:into|to) (?:the|our) (?:program|internship)/i
  ],
  [
    "rejected",
    /unfortunately|not (?:to )?(?:be )?(?:moving|move|proceed(?:ing)?)(?: you| your (?:application|candidacy))? forward|(?:won't|will not|unable to) (?:be )?(?:moving|move) (?:you |your application )?forward|not (?:able to )?offer you|other applicants|closest possible fit|not a match|(?:pursue|move forward with|proceed with) other candidates|position has been filled|regret to inform|will not be (?:moving|proceeding)|decided not to|no longer (?:being )?considered|not been selected|not selected/i
  ],
  // A test platform or an invitation to take one; the general words
  // (TEST_WORDS) count only outside a confirmation, see classify
  [
    "assessment",
    /hackerrank|codesignal|codility|coderbyte|testgorilla|imocha|mettl|pymetrics|harver|karat\b|hirevue|(?:complete|take|start) (?:an?|the|your|our) (?:online |technical |coding |skills? )?(?:assessment|challenge|exercise)|assessment invitation|invited to (?:complete|take)/i
  ],
  [
    "interview",
    /(?:invite|invitation) (?:you )?to (?:an? )?(?:interview|call|chat)|like to schedule|schedule (?:a|an|your) (?:call|interview|time|chat)|(?:select|choose|book|pick) a time|calendly\.com|phone screen|your availability/i
  ],
  // Moved forward without a test or interview yet ("[Next Steps]",
  // "we'd like to move forward with your application")
  [
    "next_step",
    /^\s*\[?next steps?\]|next steps? in (?:the|our) (?:hiring |interview |selection )?process|(?:like|love|want) to (?:move forward with you|move you forward|learn more about you)|(?:move|moving|advance|advancing) (?:you |your (?:application|candidacy) )?(?:forward to|to) the next (?:stage|step|round)|you(?:'ve| have) been selected (?:to|for) (?:move forward|the next)|prioritize your review/i
  ],
  [
    "confirmation",
    /thank(?:s| you) for (?:applying|your (?:application|interest|continued interest))|(?:received|receipt of) your application|application (?:has been|was) (?:received|submitted)|we have received|submitted (?:another|an|your) application/i
  ]
];

// "If you are not selected…" in a confirmation is not a rejection:
// a phrase counts only when no "if"/"should"/"whether" comes just before
function says(text: string, pattern: RegExp): boolean {
  const global = new RegExp(pattern.source, "gi");
  for (const match of text.matchAll(global)) {
    // The sentence up to the phrase
    const before =
      text
        .slice(Math.max(0, match.index! - 200), match.index)
        .split(/[.!?]\s/)
        .pop() ?? "";
    if (!/\b(?:if|should|whether|in case|unless)\b[^.!?]*$/i.test(before)) return true;
  }
  return false;
}

// "Online assessment", "coding challenge", "take-home": a test when the
// email is about one, but a confirmation often just describes the
// process ("our process: a technical assessment, then interviews")
const TEST_WORDS =
  /online assessment|coding (?:challenge|assessment|test)|take.home|technical (?:assessment|challenge|test)/i;

// Decides what an email means by looking for typical phrases (no AI)
export function classify(text: string): Outcome {
  const outcome = RULES.find(([, pattern]) => says(text, pattern))?.[0] ?? "unknown";
  if ((outcome === "confirmation" || outcome === "unknown") && says(text, TEST_WORDS)) {
    const confirmation = RULES.find(([o]) => o === "confirmation")![1];
    return says(text, confirmation) ? "confirmation" : "assessment";
  }
  return outcome;
}

// "Acme Robotics, Inc." -> "acme robotics"
const normalize = (name: string) =>
  name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(
      /\b(?:inc|llc|ltd|corp|corporation|co|company|technologies|technology|labs|group|holdings)\b\.?/g,
      " "
    )
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

// For reading dates such as "by Dec 23" and "within five days"
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  ten: 10,
  fourteen: 14
};
// Words that put a date or a time span next to the test's end
const DUE = String.raw`\b(?:due|deadline|expires?|expiration|by|before|no later than|until|within|in the next|complete (?:it |this |the \w+ )?(?:in|within))`;

// A test's deadline from its email, by fixed phrases: "within 7 days",
// "expires in 72 hours", "complete by March 5", "deadline: 3/5/2027",
// "before Friday, Mar 5, 2027". The end of that day, local time; null
// when none is found or it is not 0-60 days after the email.
export function assessmentDeadline(text: string, receivedAt: Date): Date | null {
  const t = text.replace(/\s+/g, " ").slice(0, 8000);
  const inRange = (d: Date) =>
    d.getTime() >= receivedAt.getTime() - 86_400_000 && d.getTime() <= receivedAt.getTime() + 60 * 86_400_000;
  const endOfDay = (d: Date) => {
    d.setHours(23, 59, 0, 0);
    return d;
  };

  // "within 7 days", "expires in 72 hours", "in the next two weeks"
  const count = `(\\d{1,3}|${Object.keys(NUMBER_WORDS).join("|")})\\s*(?:\\(\\d+\\)\\s*)?(business days?|days?|hours?|weeks?)`;
  const span =
    new RegExp(String.raw`\byou (?:will )?have ${count} to\b`, "i").exec(t) ??
    new RegExp(String.raw`${DUE}\s*(?:of receiving this|of this email)?\s*(?:in\s+)?${count}`, "i").exec(t);
  if (span) {
    const n = Number(span[1]) || NUMBER_WORDS[span[1]!.toLowerCase()]!;
    const unit = span[2]!.toLowerCase();
    const days = unit.startsWith("hour")
      ? n / 24
      : unit.startsWith("week")
        ? n * 7
        : unit.startsWith("business")
          ? Math.ceil((n * 7) / 5)
          : n;
    const d = new Date(receivedAt.getTime() + days * 86_400_000);
    if (inRange(d)) return unit.startsWith("hour") ? d : endOfDay(d);
  }

  const month = String.raw`(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?`;
  const weekday = String.raw`(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+)?`;
  const year = String.raw`(?:,?\s+(20\d\d))?`;
  const lead = String.raw`${DUE}:?\s*(?:on\s+|the\s+)?(?:11:59\s*[ap]m\s*(?:[a-z]{2,4}\s*)?(?:on\s+)?)?${weekday}`;
  const found: { m: number; d: number; y: number | null }[] = [];
  // "March 5", "Mar. 5th, 2027"
  let m = new RegExp(String.raw`${lead}${month}\s+(\d{1,2})(?:st|nd|rd|th)?${year}`, "i").exec(t);
  if (m)
    found.push({
      m: MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase()),
      d: Number(m[2]),
      y: m[3] ? Number(m[3]) : null
    });
  // "5 March 2027"
  m = new RegExp(String.raw`${lead}(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?${month}${year}`, "i").exec(t);
  if (m)
    found.push({
      m: MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase()),
      d: Number(m[1]),
      y: m[3] ? Number(m[3]) : null
    });
  // "3/5/2027", "3/5" (U.S. month first), "2027-03-05"
  m = new RegExp(String.raw`${lead}(\d{1,2})/(\d{1,2})(?:/(20\d\d|\d\d))?\b`, "i").exec(t);
  if (m)
    found.push({
      m: Number(m[1]) - 1,
      d: Number(m[2]),
      y: m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : null
    });
  m = new RegExp(String.raw`${lead}(20\d\d)-(\d{2})-(\d{2})`, "i").exec(t);
  if (m) found.push({ m: Number(m[2]) - 1, d: Number(m[3]), y: Number(m[1]) });

  for (const f of found) {
    if (f.m < 0 || f.m > 11 || f.d < 1 || f.d > 31) continue;
    let d = endOfDay(new Date(f.y ?? receivedAt.getFullYear(), f.m, f.d));
    // No year: a date before the email is next year's
    if (f.y === null && d.getTime() < receivedAt.getTime() - 86_400_000)
      d = endOfDay(new Date(receivedAt.getFullYear() + 1, f.m, f.d));
    if (d.getDate() === f.d && inRange(d)) return d;
  }
  return null;
}

// One line from the top of an email, such as the sender or subject
function header(part: Part, name: string): string {
  return part.headers?.find(h => h.name.toLowerCase() === name)?.value ?? "";
}

// The submission this email is about: the company named in the
// sender (domain or name), else in the subject or text when the
// sender is an applicant-tracking site; longest name wins
function matchSubmission(
  submissions: Submission[],
  email: { domain: string; fromName: string; subject: string; text: string; receivedAt: Date }
): Submission | null {
  const domain = email.domain.replace(/[^a-z0-9]/g, "");
  const sender = ` ${normalize(email.fromName)} `;
  const content = ` ${normalize(`${email.subject} ${email.text.slice(0, 3000)}`)} `;
  const viaAts = ATS_DOMAINS.test(email.domain);

  let best: Submission | null = null;
  let bestLength = 0;

  for (const submission of submissions) {
    // A reply comes after the application (a day of slack for time
    // zones); a manual entry has the date it was recorded, not applied
    if (
      submission.via !== "manual" &&
      email.receivedAt.getTime() < new Date(submission.submitted_at).getTime() - 86_400_000
    )
      continue;

    const name = normalize(submission.company_name);
    if (name.length < 3) continue;

    // "Rakuten" sending for "Rakuten International"
    const firstWord = name.split(" ")[0]!;
    const found =
      domain.includes(name.replace(/ /g, "")) ||
      sender.includes(` ${name} `) ||
      (firstWord.length >= 4 && sender.trim() === firstWord) ||
      (viaAts && content.includes(` ${name} `));

    if (found && name.length > bestLength) {
      best = submission;
      bestLength = name.length;
    }
  }

  return best;
}

// Replies since the first submission (or `since`), newest first
export async function findReplies(since?: Date, limit = 400, skip = new Set<string>()): Promise<Reply[]> {
  const submissions: Submission[] = (
    await pool.query(
      `SELECT id, company_name, title, submitted_at, via FROM submissions ORDER BY submitted_at`
    )
  ).rows;
  if (!submissions.length) return [];

  // Workday, Lever and company-site applications waiting for the
  // user; a company with two of them is ambiguous and left out
  const pendingRows: Submission[] = (
    await pool.query(`
    SELECT id, company_name, title, created_at AS submitted_at, 'pending' AS via
    FROM applications
    WHERE status IN ('manual_review', 'ready_for_review', 'approved')
      AND application_url NOT ILIKE 'https://%greenhouse.io/%'
  `)
  ).rows;
  const perCompany = new Map<string, number>();
  for (const p of pendingRows)
    perCompany.set(normalize(p.company_name), (perCompany.get(normalize(p.company_name)) ?? 0) + 1);
  const pending = pendingRows.filter(p => perCompany.get(normalize(p.company_name)) === 1);

  const after = since ?? new Date(new Date(submissions[0]!.submitted_at).getTime() - 86_400_000);
  // Rejections often name none of these ("decided not to move forward")
  const query =
    `after:${Math.floor(after.getTime() / 1000)} ` +
    `(application OR applying OR applied OR candidacy OR interview OR assessment OR position OR role OR opportunity ` +
    `OR interest OR "next steps" OR "move forward" OR congratulations OR offer OR hackerrank OR codesignal OR unfortunately) ` +
    `-"security code" -from:me -category:promotions -category:social`;

  const token = await accessToken();
  const ids: string[] = [];
  let pageToken = "";

  while (ids.length < limit) {
    const page = await get<{ messages?: { id: string }[]; nextPageToken?: string }>(
      token,
      `/messages?maxResults=100&q=${encodeURIComponent(query)}${pageToken ? `&pageToken=${pageToken}` : ""}`
    );
    ids.push(...(page.messages ?? []).map(m => m.id));
    if (!page.nextPageToken) break;
    pageToken = page.nextPageToken;
  }

  const replies: Reply[] = [];

  // Oldest first: when Google's limit stops the reading, what was read is
  // kept and the next check goes on from there
  for (const id of ids
    .filter(id => !skip.has(id))
    .slice(0, limit)
    .reverse()) {
    let message: { internalDate: string; payload: Part };
    try {
      message = await get(token, `/messages/${id}?format=full`);
    } catch (error) {
      // After a rules change every email must be read (no skip list)
      if (error instanceof GmailQuotaError && replies.length && skip.size) break;
      throw error;
    }
    const from = header(message.payload, "from");
    const domain = (/@([^>\s]+)/.exec(from)?.[1] ?? "").toLowerCase();
    // Display name, else the part before @ ("Rakuten@myworkday.com")
    const fromName = from
      .replace(/<[^>]*>/, "")
      .replace(/"/g, "")
      .replace(/@\S+$/, "")
      .trim();
    const subject = header(message.payload, "subject");
    const { text } = emailContent(message.payload);
    const receivedAt = new Date(Number(message.internalDate));

    const email = { domain, fromName, subject, text, receivedAt };
    const submission = matchSubmission(submissions, email);
    // Only when nothing sent to this company matches
    const pendingApp = submission ? null : matchSubmission(pending, email);

    const outcome = classify(`${subject} ${text.slice(0, 5000)}`);
    replies.push({
      messageId: id,
      receivedAt,
      senderDomain: domain,
      senderCompany: fromName
        .replace(
          /\b(?:talent acquisition|recruiting|recruitment|careers?|hiring team|hiring|jobs|team|hr|no.?reply|notifications?|workday|greenhouse|lever)\b/gi,
          " "
        )
        .replace(/[^A-Za-z0-9&.' -]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80),
      submission: submission && {
        id: submission.id,
        company: submission.company_name,
        title: submission.title,
        submittedAt: submission.submitted_at
      },
      pendingApplicationId: pendingApp ? Number(pendingApp.id) : null,
      outcome,
      deadline: outcome === "assessment" ? assessmentDeadline(`${subject} ${text}`, receivedAt) : null
    });
  }

  return replies.reverse();
}

// Strength of a submission's outcome: a label only replaces a weaker
// one (a confirmation never overwrites a rejection; a rejection
// after an interview does replace it)
const RANK: Record<string, number> = {
  applied: 0,
  next_step: 1,
  assessment: 2,
  interview: 3,
  rejected: 4,
  offer: 5
};

// What a check found
export type CheckResult = {
  checked: number;
  // Replies that changed a submission's outcome, and rejections,
  // interviews, assessments and offers for jobs not in the history
  // (inHistory false: applied outside the app)
  changed: {
    company: string;
    title: string;
    outcome: Outcome;
    receivedAt: Date;
    inHistory: boolean;
    markedSent?: boolean;
    deadline?: Date | null;
  }[];
};

// Records an extension application as sent because the company's
// email confirms it; returns its row in the submissions history
async function markSentFromEmail(applicationId: number, receivedAt: Date): Promise<Reply["submission"]> {
  const updated = await pool.query(
    `
    UPDATE applications
    SET status = 'submitted', submitted_at = $2, last_error = NULL, updated_at = NOW(),
        form_data = COALESCE(form_data, '{}'::jsonb) || jsonb_build_object(
          'approval', jsonb_build_object('state', 'approved', 'approvedAt', NOW(), 'via', 'email'),
          'submission', jsonb_build_object('confirmedAt', $2::timestamptz, 'via', 'email'))
    WHERE id = $1 AND status IN ('manual_review', 'ready_for_review', 'approved')
    RETURNING application_url
  `,
    [applicationId, receivedAt]
  );
  if (!updated.rowCount) return null;

  const row = (
    await pool.query(
      `SELECT id, company_name, title, submitted_at FROM submissions WHERE application_url = $1`,
      [updated.rows[0].application_url]
    )
  ).rows[0];
  return row
    ? { id: row.id, company: row.company_name, title: row.title, submittedAt: row.submitted_at }
    : null;
}

// Reads emails not checked before, saves one row per email in
// email_replies and updates submissions.outcome. One check at a time: the
// button during a scheduled check waits for that one.
let checking: Promise<CheckResult> | null = null;
// Checks for replies now. When a check is already running, its result is shared.
export function checkReplies(): Promise<CheckResult> {
  checking ??= readReplies()
    .then(
      async result => {
        await saveCheck(null);
        return result;
      },
      async error => {
        await saveCheck(error instanceof Error ? error.message : String(error));
        throw error;
      }
    )
    .finally(() => {
      checking = null;
    });
  return checking;
}

// When the email was last checked, and why that failed (shown on Today)
export type EmailCheck = { at: string; problem: string | null };

// Remembers when email was last checked, and what went wrong
async function saveCheck(problem: string | null): Promise<void> {
  await pool
    .query(
      `
    INSERT INTO settings (name, value) VALUES ('email_check', $1::jsonb)
    ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
  `,
      [JSON.stringify({ at: new Date().toISOString(), problem } satisfies EmailCheck)]
    )
    .catch(error => console.error("Could not save the email check:", error.message));
}

// When email was last checked
export async function lastEmailCheck(): Promise<EmailCheck | null> {
  return (await pool.query(`SELECT value FROM settings WHERE name = 'email_check'`)).rows[0]?.value ?? null;
}

const CHECK_EVERY_MS = 2 * 60 * 60_000;
// True when the last check is too long ago
export const emailCheckDue = (last: string | null, now = Date.now()) =>
  !last || now - new Date(last).getTime() >= CHECK_EVERY_MS;

// Every 2 hours while the app runs; any
// check (also the button, also a failed one) starts the 2 hours again.
// Looks at the clock once a minute, so a check missed while the PC slept
// happens right after it wakes up.
export function scheduleEmailChecks(): void {
  let tried: string | null = null;
  setInterval(async () => {
    if (!gmailConnected() || checking || !emailCheckDue(tried)) return;
    try {
      if (!emailCheckDue((await lastEmailCheck())?.at ?? null)) return;
      tried = new Date().toISOString();
      const { checked, changed } = await checkReplies();
      console.log(`Email check: ${checked} new, ${changed.length} updates.`);
    } catch (error) {
      console.error("Reply check failed:", error instanceof Error ? error.message : error);
    }
  }, 60_000);
}

// The check itself: find new emails, sort them and update the applications
async function readReplies(): Promise<CheckResult> {
  // Added after the table: an install updated without setup gets it here
  await pool.query(`ALTER TABLE email_replies ADD COLUMN IF NOT EXISTS deadline TIMESTAMPTZ`);
  const last = (await pool.query(`SELECT max(received_at) AS last FROM email_replies`)).rows[0]
    ?.last as Date | null;

  // New rules: read everything again once and correct stored labels
  const version = (
    await pool.query(`SELECT value FROM settings WHERE name = 'reply_rules'`).catch(() => ({ rows: [] }))
  ).rows[0]?.value?.version;
  const recheck = version !== RULES_VERSION;

  // Two days of overlap; emails already saved are skipped
  const since = last && !recheck ? new Date(new Date(last).getTime() - 2 * 86_400_000) : undefined;
  const stored = new Map<string, string>(
    (await pool.query(`SELECT message_id, outcome FROM email_replies`)).rows.map(r => [
      r.message_id,
      r.outcome
    ])
  );

  const replies = await findReplies(
    since,
    recheck ? 1500 : 400,
    recheck ? new Set() : new Set(stored.keys())
  );
  const changed: CheckResult["changed"] = [];

  // Oldest first, so the latest reply decides between equal labels
  for (const reply of [...replies].reverse()) {
    // A confirmation or any answer from the company means the user
    // sent it: recorded as submitted (via "email"); the trigger adds
    // it to the history, and this reply is then matched to it
    if (
      !reply.submission &&
      reply.pendingApplicationId &&
      (reply.outcome === "confirmation" || reply.outcome in RANK)
    ) {
      const sent = await markSentFromEmail(reply.pendingApplicationId, reply.receivedAt);
      if (sent) {
        reply.submission = sent;
        changed.push({
          company: sent.company,
          title: sent.title,
          outcome: "confirmation",
          receivedAt: reply.receivedAt,
          inHistory: true,
          markedSent: true
        });
      }
    }

    // Already known with this label: nothing new to report
    const known = stored.get(reply.messageId) === reply.outcome;

    await pool.query(
      `
      INSERT INTO email_replies (message_id, submission_id, outcome, sender_domain, company_hint, received_at, deadline)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (message_id) DO UPDATE SET
        outcome = EXCLUDED.outcome,
        deadline = EXCLUDED.deadline,
        submission_id = COALESCE(EXCLUDED.submission_id, email_replies.submission_id),
        company_hint = EXCLUDED.company_hint
    `,
      [
        reply.messageId,
        reply.submission?.id ?? null,
        reply.outcome,
        reply.senderDomain.slice(0, 200),
        reply.submission ? null : reply.senderCompany || null,
        reply.receivedAt,
        reply.deadline
      ]
    );

    if (!(reply.outcome in RANK)) continue;

    if (!reply.submission) {
      if (known) continue;
      changed.push({
        company: reply.senderCompany || reply.senderDomain,
        title: "not in your history (applied outside the app?)",
        outcome: reply.outcome,
        receivedAt: reply.receivedAt,
        inHistory: false,
        deadline: reply.deadline
      });
      continue;
    }

    const result = await pool.query(
      `
      UPDATE submissions
      SET outcome = $2, outcome_updated_at = $3
      WHERE id = $1 AND (
        CASE outcome WHEN 'applied' THEN 0 WHEN 'next_step' THEN 1 WHEN 'assessment' THEN 2
          WHEN 'interview' THEN 3 WHEN 'rejected' THEN 4 WHEN 'offer' THEN 5 ELSE 0 END
      ) < $4
    `,
      [reply.submission.id, reply.outcome, reply.receivedAt, RANK[reply.outcome]]
    );

    if (result.rowCount) {
      changed.push({
        company: reply.submission.company,
        title: reply.submission.title,
        outcome: reply.outcome,
        receivedAt: reply.receivedAt,
        inHistory: true,
        deadline: reply.deadline
      });
    }
  }

  if (recheck) {
    // Labels only go up during a normal check; after new rules a label
    // may also go down (a confirmation read as a test): each submission's
    // label is its strongest reply again, or "applied" without one
    await pool.query(`
      UPDATE submissions s SET outcome = COALESCE(best.outcome, 'applied')
      FROM (
        SELECT s2.id, (
          SELECT r.outcome FROM email_replies r
          WHERE r.submission_id = s2.id AND r.outcome IN ('next_step', 'assessment', 'interview', 'rejected', 'offer')
          ORDER BY CASE r.outcome WHEN 'next_step' THEN 1 WHEN 'assessment' THEN 2 WHEN 'interview' THEN 3
            WHEN 'rejected' THEN 4 WHEN 'offer' THEN 5 END DESC, r.received_at DESC
          LIMIT 1) AS outcome
        FROM submissions s2 WHERE s2.outcome IN ('next_step', 'assessment', 'interview', 'rejected', 'offer')
      ) best
      WHERE s.id = best.id AND s.outcome IS DISTINCT FROM COALESCE(best.outcome, 'applied')
    `);
    await pool.query(
      `
      INSERT INTO settings (name, value) VALUES ('reply_rules', $1::jsonb)
      ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
    `,
      [JSON.stringify({ version: RULES_VERSION })]
    );
  }

  // The phone: one notification per new reply (a recheck of old mail
  // can find many: then one summary)
  const WORD: Record<string, string> = {
    rejected: "said no",
    interview: "wants an interview",
    assessment: "sent a test",
    offer: "made an offer!",
    next_step: "moved you to the next step",
    confirmation: "confirmed your application"
  };
  const fresh = changed.filter(c => Date.now() - c.receivedAt.getTime() < 3 * 86_400_000);
  if (fresh.length > 4) await notify("reply", `${fresh.length} company replies`, "Open the app to see them.");
  else
    for (const c of fresh) {
      const due = c.deadline
        ? `Due ${c.deadline.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}.`
        : "";
      await notify(
        "reply",
        `${c.company} ${WORD[c.outcome] ?? "replied"}`,
        [c.inHistory ? c.title : "", due].filter(Boolean).join(" · ")
      );
    }

  return { checked: replies.length, changed };
}
