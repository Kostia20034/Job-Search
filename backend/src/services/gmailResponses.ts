import { pool } from "../database/connection.js";
import { accessToken, get, emailContent, type Part } from "./gmailCodes.js";
import { notify } from "./notify.js";

// Admin-only, read-only: finds company replies to submitted
// applications in the admin's Gmail and classifies them. Only the
// label and date are kept; email content, subjects and links are
// never stored or logged.

export type Outcome = "confirmation" | "next_step" | "assessment" | "interview" | "rejected" | "offer" | "unknown";

// Bump when RULES or the search change: the next check reads every
// email again (from the first submission) and corrects stored labels
const RULES_VERSION = 2;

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
};

type Submission = { id: number; company_name: string; title: string; submitted_at: Date; via: string | null };

// Sites that send mail for many companies: the company is found in
// the sender name, subject or text instead of the domain
const ATS_DOMAINS = /greenhouse|lever\.co|workday|ashbyhq|icims|smartrecruiters|jobvite|taleo|successfactors|myworkday|hire\.|bamboohr|workable|eightfold|avature|phenom|oracle/i;

// Strongest first: an email with an interview invite that also says
// "thank you for applying" is an interview
const RULES: [Outcome, RegExp][] = [
  ["offer", /\b(?:pleased|happy|excited|delighted|thrilled) to (?:extend|offer you)|offer letter|extend (?:you )?an offer|offer of (?:employment|internship)|congratulations[^.!?]{0,80}\b(?:offer|accepted|selected for (?:the|our|this) (?:position|role|internship|program))|welcome (?:aboard|to the team)|accepted (?:into|to) (?:the|our) (?:program|internship)/i],
  ["rejected", /unfortunately|not (?:to )?(?:be )?(?:moving|move|proceed(?:ing)?)(?: you| your (?:application|candidacy))? forward|(?:won't|will not|unable to) (?:be )?(?:moving|move) (?:you |your application )?forward|not (?:able to )?offer you|other applicants|closest possible fit|not a match|(?:pursue|move forward with|proceed with) other candidates|position has been filled|regret to inform|will not be (?:moving|proceeding)|decided not to|no longer (?:being )?considered|not been selected|not selected/i],
  ["assessment", /hackerrank|codesignal|codility|coderbyte|testgorilla|imocha|mettl|pymetrics|harver|online assessment|coding (?:challenge|assessment|test)|take.home|technical (?:assessment|challenge|test)|karat\b|hirevue|(?:complete|take|start) (?:an?|the|your|our) (?:online |technical |coding |skills? )?(?:assessment|challenge|exercise)|assessment invitation|invited to (?:complete|take)/i],
  ["interview", /(?:invite|invitation) (?:you )?to (?:an? )?(?:interview|call|chat)|like to schedule|schedule (?:a|an|your) (?:call|interview|time|chat)|(?:select|choose|book|pick) a time|calendly\.com|phone screen|your availability/i],
  // Moved forward without a test or interview yet ("[Next Steps]",
  // "we'd like to move forward with your application")
  ["next_step", /^\s*\[?next steps?\]|next steps? in (?:the|our) (?:hiring |interview |selection )?process|(?:like|love|want) to (?:move forward with you|move you forward|learn more about you)|(?:move|moving|advance|advancing) (?:you |your (?:application|candidacy) )?(?:forward to|to) the next (?:stage|step|round)|you(?:'ve| have) been selected (?:to|for) (?:move forward|the next)|prioritize your review/i],
  ["confirmation", /thank(?:s| you) for (?:applying|your (?:application|interest|continued interest))|(?:received|receipt of) your application|application (?:has been|was) (?:received|submitted)|we have received|submitted (?:another|an|your) application/i]
];

// "If you are not selected…" in a confirmation is not a rejection:
// a phrase counts only when no "if"/"should"/"whether" comes just before
function says(text: string, pattern: RegExp): boolean {
  const global = new RegExp(pattern.source, "gi");
  for (const match of text.matchAll(global)) {
    // The sentence up to the phrase
    const before = text.slice(Math.max(0, match.index! - 200), match.index).split(/[.!?]\s/).pop() ?? "";
    if (!/\b(?:if|should|whether|in case|unless)\b[^.!?]*$/i.test(before)) return true;
  }
  return false;
}

export function classify(text: string): Outcome {
  return RULES.find(([, pattern]) => says(text, pattern))?.[0] ?? "unknown";
}

// "Acme Robotics, Inc." -> "acme robotics"
const normalize = (name: string) => name
  .toLowerCase()
  .replace(/&/g, " and ")
  .replace(/\b(?:inc|llc|ltd|corp|corporation|co|company|technologies|technology|labs|group|holdings)\b\.?/g, " ")
  .replace(/[^a-z0-9]+/g, " ")
  .trim();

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
    if (submission.via !== "manual" &&
      email.receivedAt.getTime() < new Date(submission.submitted_at).getTime() - 86_400_000) continue;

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
  const submissions: Submission[] = (await pool.query(
    `SELECT id, company_name, title, submitted_at, via FROM submissions ORDER BY submitted_at`
  )).rows;
  if (!submissions.length) return [];

  // Workday, Lever and company-site applications waiting for the
  // user; a company with two of them is ambiguous and left out
  const pendingRows: Submission[] = (await pool.query(`
    SELECT id, company_name, title, created_at AS submitted_at, 'pending' AS via
    FROM applications
    WHERE status IN ('manual_review', 'ready_for_review', 'approved')
      AND application_url NOT ILIKE 'https://%greenhouse.io/%'
  `)).rows;
  const perCompany = new Map<string, number>();
  for (const p of pendingRows) perCompany.set(normalize(p.company_name), (perCompany.get(normalize(p.company_name)) ?? 0) + 1);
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

  for (const id of ids.filter(id => !skip.has(id)).slice(0, limit)) {
    // Stays under Gmail's per-minute quota
    await new Promise(resolve => setTimeout(resolve, 250));
    const message = await get<{ internalDate: string; payload: Part }>(token, `/messages/${id}?format=full`);
    const from = header(message.payload, "from");
    const domain = (/@([^>\s]+)/.exec(from)?.[1] ?? "").toLowerCase();
    // Display name, else the part before @ ("Rakuten@myworkday.com")
    const fromName = from.replace(/<[^>]*>/, "").replace(/"/g, "").replace(/@\S+$/, "").trim();
    const subject = header(message.payload, "subject");
    const { text } = emailContent(message.payload);
    const receivedAt = new Date(Number(message.internalDate));

    const email = { domain, fromName, subject, text, receivedAt };
    const submission = matchSubmission(submissions, email);
    // Only when nothing sent to this company matches
    const pendingApp = submission ? null : matchSubmission(pending, email);

    replies.push({
      messageId: id,
      receivedAt,
      senderDomain: domain,
      senderCompany: fromName
        .replace(/\b(?:talent acquisition|recruiting|recruitment|careers?|hiring team|hiring|jobs|team|hr|no.?reply|notifications?|workday|greenhouse|lever)\b/gi, " ")
        .replace(/[^A-Za-z0-9&.' -]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80),
      submission: submission && {
        id: submission.id,
        company: submission.company_name,
        title: submission.title,
        submittedAt: submission.submitted_at
      },
      pendingApplicationId: pendingApp ? Number(pendingApp.id) : null,
      outcome: classify(`${subject} ${text.slice(0, 5000)}`)
    });
  }

  return replies;
}

// Strength of a submission's outcome: a label only replaces a weaker
// one (a confirmation never overwrites a rejection; a rejection
// after an interview does replace it)
const RANK: Record<string, number> = { applied: 0, next_step: 1, assessment: 2, interview: 3, rejected: 4, offer: 5 };

export type CheckResult = {
  checked: number;
  // Replies that changed a submission's outcome, and rejections,
  // interviews, assessments and offers for jobs not in the history
  // (inHistory false: applied outside the app)
  changed: { company: string; title: string; outcome: Outcome; receivedAt: Date; inHistory: boolean; markedSent?: boolean }[];
};

// Records an extension application as sent because the company's
// email confirms it; returns its row in the submissions history
async function markSentFromEmail(applicationId: number, receivedAt: Date): Promise<Reply["submission"]> {
  const updated = await pool.query(`
    UPDATE applications
    SET status = 'submitted', submitted_at = $2, last_error = NULL, updated_at = NOW(),
        form_data = COALESCE(form_data, '{}'::jsonb) || jsonb_build_object(
          'approval', jsonb_build_object('state', 'approved', 'approvedAt', NOW(), 'via', 'email'),
          'submission', jsonb_build_object('confirmedAt', $2::timestamptz, 'via', 'email'))
    WHERE id = $1 AND status IN ('manual_review', 'ready_for_review', 'approved')
    RETURNING application_url
  `, [applicationId, receivedAt]);
  if (!updated.rowCount) return null;

  const row = (await pool.query(
    `SELECT id, company_name, title, submitted_at FROM submissions WHERE application_url = $1`,
    [updated.rows[0].application_url]
  )).rows[0];
  return row ? { id: row.id, company: row.company_name, title: row.title, submittedAt: row.submitted_at } : null;
}

// Reads emails not checked before, saves one row per email in
// email_replies and updates submissions.outcome
export async function checkReplies(): Promise<CheckResult> {
  const last = (await pool.query(
    `SELECT max(received_at) AS last FROM email_replies`
  )).rows[0]?.last as Date | null;

  // New rules: read everything again once and correct stored labels
  const version = (await pool.query(`SELECT value FROM settings WHERE name = 'reply_rules'`).catch(() => ({ rows: [] }))).rows[0]?.value?.version;
  const recheck = version !== RULES_VERSION;

  // Two days of overlap; emails already saved are skipped
  const since = last && !recheck ? new Date(new Date(last).getTime() - 2 * 86_400_000) : undefined;
  const stored = new Map<string, string>((await pool.query(
    `SELECT message_id, outcome FROM email_replies`
  )).rows.map(r => [r.message_id, r.outcome]));

  const replies = await findReplies(since, recheck ? 1500 : 400, recheck ? new Set() : new Set(stored.keys()));
  const changed: CheckResult["changed"] = [];

  // Oldest first, so the latest reply decides between equal labels
  for (const reply of [...replies].reverse()) {
    // A confirmation or any answer from the company means the user
    // sent it: recorded as submitted (via "email"); the trigger adds
    // it to the history, and this reply is then matched to it
    if (!reply.submission && reply.pendingApplicationId && (reply.outcome === "confirmation" || reply.outcome in RANK)) {
      const sent = await markSentFromEmail(reply.pendingApplicationId, reply.receivedAt);
      if (sent) {
        reply.submission = sent;
        changed.push({ company: sent.company, title: sent.title, outcome: "confirmation", receivedAt: reply.receivedAt, inHistory: true, markedSent: true });
      }
    }

    // Already known with this label: nothing new to report
    const known = stored.get(reply.messageId) === reply.outcome;

    await pool.query(`
      INSERT INTO email_replies (message_id, submission_id, outcome, sender_domain, company_hint, received_at)
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (message_id) DO UPDATE SET
        outcome = EXCLUDED.outcome,
        submission_id = COALESCE(EXCLUDED.submission_id, email_replies.submission_id),
        company_hint = EXCLUDED.company_hint
    `, [reply.messageId, reply.submission?.id ?? null, reply.outcome, reply.senderDomain.slice(0, 200),
      reply.submission ? null : reply.senderCompany || null, reply.receivedAt]);

    if (!(reply.outcome in RANK)) continue;

    if (!reply.submission) {
      if (known) continue;
      changed.push({
        company: reply.senderCompany || reply.senderDomain,
        title: "not in your history (applied outside the app?)",
        outcome: reply.outcome,
        receivedAt: reply.receivedAt,
        inHistory: false
      });
      continue;
    }

    const result = await pool.query(`
      UPDATE submissions
      SET outcome = $2, outcome_updated_at = $3
      WHERE id = $1 AND (
        CASE outcome WHEN 'applied' THEN 0 WHEN 'next_step' THEN 1 WHEN 'assessment' THEN 2
          WHEN 'interview' THEN 3 WHEN 'rejected' THEN 4 WHEN 'offer' THEN 5 ELSE 0 END
      ) < $4
    `, [reply.submission.id, reply.outcome, reply.receivedAt, RANK[reply.outcome]]);

    if (result.rowCount) {
      changed.push({
        company: reply.submission.company,
        title: reply.submission.title,
        outcome: reply.outcome,
        receivedAt: reply.receivedAt,
        inHistory: true
      });
    }
  }

  if (recheck) {
    await pool.query(`
      INSERT INTO settings (name, value) VALUES ('reply_rules', $1::jsonb)
      ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
    `, [JSON.stringify({ version: RULES_VERSION })]);
  }

  // The phone: one notification per new reply (a recheck of old mail
  // can find many: then one summary)
  const WORD: Record<string, string> = {
    rejected: "said no", interview: "wants an interview", assessment: "sent a test", offer: "made an offer!",
    next_step: "moved you to the next step", confirmation: "confirmed your application"
  };
  const fresh = changed.filter(c => Date.now() - c.receivedAt.getTime() < 3 * 86_400_000);
  if (fresh.length > 4) await notify("reply", `${fresh.length} company replies`, "Open the app to see them.");
  else for (const c of fresh) await notify("reply", `${c.company} ${WORD[c.outcome] ?? "replied"}`, c.inHistory ? c.title : "");

  return { checked: replies.length, changed };
}

// Totals for Telegram, from the saved data
export async function replyTotals() {
  const row = (await pool.query(`
    SELECT count(*)::int AS submitted,
           count(*) FILTER (WHERE outcome = 'rejected')::int AS rejected,
           count(*) FILTER (WHERE outcome = 'interview')::int AS interview,
           count(*) FILTER (WHERE outcome = 'assessment')::int AS assessment,
           count(*) FILTER (WHERE outcome = 'next_step')::int AS next_step,
           count(*) FILTER (WHERE outcome = 'offer')::int AS offer,
           (SELECT count(DISTINCT submission_id)::int FROM email_replies WHERE submission_id IS NOT NULL) AS answered,
           (SELECT count(*)::int FROM email_replies WHERE submission_id IS NULL AND outcome = 'rejected') AS outside_rejected,
           (SELECT count(*)::int FROM email_replies WHERE submission_id IS NULL AND outcome IN ('next_step', 'interview', 'assessment', 'offer')) AS outside_positive
    FROM submissions
  `)).rows[0];
  return row as {
    submitted: number; rejected: number; interview: number; assessment: number; next_step: number; offer: number; answered: number;
    outside_rejected: number; outside_positive: number;
  };
}
