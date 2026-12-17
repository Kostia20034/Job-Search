import "dotenv/config";
import { SHARED_GOOGLE_CLIENT } from "../config/googleClient.js";
import { isDemoAccount } from "../config/account.js";

// Reads emailed verification codes and Workday account verification
// links from the user's Gmail (read-only access), for users who
// connected Gmail in Settings (gmailConnect.ts); others type codes in
// the app. Codes are never
// logged or stored; message IDs are kept in memory so one email
// is not used twice.

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://gmail.googleapis.com/gmail/v1/users/me";

const POLL_MS = 10 * 1000;
const WAIT_MS = 2 * 60 * 1000;

// subject: Greenhouse names the company only there
export type Email = { text: string; html: string; subject?: string };

export type CodeSource = {
  // Gmail search, e.g. "from:greenhouse-mail.io"
  query: string;
  // The code or link in one email, or null
  extract: (email: Email) => string | null;
};

export const GREENHOUSE_CODE: CodeSource = {
  query: "from:(greenhouse-mail.io OR greenhouse.io) \"security code\"",
  extract: ({ text }) => /security code[^:]*:\s*([A-Za-z0-9]{6,10})\b/i.exec(text)?.[1] ?? null
};

// Several Greenhouse applications can be sent at once: each takes only
// a code from an email that names its company (else the code box).
// The company is in the subject ("Security code for your application
// to Figure"), not in the body.
export function greenhouseCodeFor(company: string): CodeSource {
  const name = company.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  return {
    query: GREENHOUSE_CODE.query,
    extract: email => {
      const text = `${email.subject ?? ""} ${email.text} ${email.html}`.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ");
      return name && text.includes(name) ? GREENHOUSE_CODE.extract(email) : null;
    }
  };
}

// Workday's account verification link. Only a link to the same
// Workday site (host) is accepted, so no other link is ever opened.
export function workdayVerificationLink(host: string): CodeSource {
  return {
    query: "from:(workday.com OR myworkday.com)",
    extract: ({ text, html }) => {
      const links = [
        ...[...html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)].map(m => m[1]!.replace(/&amp;/g, "&")),
        ...(text.match(/https:\/\/[^\s<>"']+/g) ?? [])
      ];

      for (const link of links) {
        try {
          const url = new URL(link);
          if (
            url.protocol === "https:" &&
            url.hostname.toLowerCase() === host &&
            /activat|verif|confirm/i.test(url.pathname + url.search)
          ) {
            return url.toString();
          }
        } catch {
          // Not a URL
        }
      }

      return null;
    }
  };
}

// Message IDs whose code was already handed out
const used = new Set<string>();

// The app's Google registration: .env, else the one shipped with the app
export function gmailClient(): { id: string; secret: string } | null {
  const id = process.env.GMAIL_CLIENT_ID || SHARED_GOOGLE_CLIENT.id;
  const secret = process.env.GMAIL_CLIENT_SECRET || SHARED_GOOGLE_CLIENT.secret;
  return id && secret ? { id, secret } : null;
}

// On when the user connected Gmail (never in the Demo account)
export function gmailConnected(): boolean {
  return Boolean(gmailClient() && process.env.GMAIL_REFRESH_TOKEN) && !isDemoAccount();
}

export async function accessToken(): Promise<string> {
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: gmailClient()!.id,
      client_secret: gmailClient()!.secret,
      refresh_token: process.env.GMAIL_REFRESH_TOKEN!,
      grant_type: "refresh_token"
    }),
    signal: AbortSignal.timeout(15000)
  });

  const body = await response.json() as { access_token?: string; error?: string };

  if (!response.ok || !body.access_token) {
    throw new Error(
      body.error === "invalid_grant"
        ? "Gmail access expired or was taken back; press Connect Gmail in Settings again"
        : `Gmail token request failed (${response.status})`
    );
  }

  return body.access_token;
}

export async function get<T>(token: string, path: string): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) throw new Error(`Gmail request failed (${response.status})`);

  return await response.json() as T;
}

export type Part = {
  mimeType?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string };
  parts?: Part[];
};

// Plain text of an email (text/plain parts, else HTML without
// tags) and its HTML
export function emailContent(part: Part): Email {
  const plain: string[] = [];
  const html: string[] = [];

  const stack = [part];

  while (stack.length) {
    const p = stack.pop()!;
    const data = p.body?.data
      ? Buffer.from(p.body.data, "base64url").toString("utf8")
      : "";

    if (p.mimeType === "text/plain") plain.push(data);
    if (p.mimeType === "text/html") html.push(data);

    stack.push(...(p.parts ?? []));
  }

  const text = plain.length
    ? plain.join("\n")
    : html.join("\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ");

  const subject = part.headers?.find(h => h.name.toLowerCase() === "subject")?.value ?? "";

  return { text: text.replace(/\s+/g, " "), html: html.join("\n"), subject };
}

// Newest unused code that arrived after `since`, or null
async function findCode(source: CodeSource, since: number): Promise<string | null> {
  const token = await accessToken();
  const q = `${source.query} after:${Math.floor(since / 1000)}`;

  const list = await get<{ messages?: { id: string }[] }>(
    token,
    `/messages?maxResults=5&q=${encodeURIComponent(q)}`
  );

  // Gmail lists newest first
  for (const { id } of list.messages ?? []) {
    if (used.has(id)) continue;

    const message = await get<{ internalDate: string; payload: Part }>(
      token,
      `/messages/${id}?format=full`
    );

    if (Number(message.internalDate) < since) continue;

    const code = source.extract(emailContent(message.payload));

    if (code) {
      used.add(id);
      return code;
    }
  }

  return null;
}

// Polls Gmail for up to two minutes. Returns null if no code (or
// link) came, so the caller can fall back to asking the user.
export async function waitForEmailCode(
  source: CodeSource,
  since: number
): Promise<string | null> {

  const deadline = Date.now() + WAIT_MS;

  while (Date.now() < deadline) {
    const code = await findCode(source, since);

    if (code) return code;

    await new Promise(resolve => setTimeout(resolve, POLL_MS));
  }

  return null;
}
