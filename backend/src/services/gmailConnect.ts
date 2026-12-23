/*
 * Connecting Gmail
 *
 * In plain words: opens Google's own sign-in page, so the user can allow the app to read email.
 * The app never sees the Google password, and the user can disconnect at any time.
 */

import { createServer, type Server } from "node:http";
import { randomBytes } from "node:crypto";
import { writeEnv } from "../api/keysApi.js";
import { gmailClient, gmailConnected, accessToken, get } from "./gmailCodes.js";

// Settings → "Connect Gmail": Google's own sign-in page, read-only
// access. The key Google gives back (GMAIL_REFRESH_TOKEN) is saved only
// in this computer's backend/.env. Used for Workday's verification links and
// company replies (gmailCodes.ts, gmailResponses.ts); never to send,
// change or delete email.

const SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
// The short page the browser shows after signing in
const PAGE = (text: string) => `<!doctype html><meta charset="utf-8"><title>CS Basher</title>
<body style="font:16px system-ui,sans-serif;display:grid;place-items:center;height:90vh;margin:0"><p>${text}</p></body>`;

let waiting: Server | null = null;
let connectedEmail: string | null = null;

// Is Gmail connected, and with which address?
export async function gmailStatus() {
  const available = Boolean(gmailClient());
  const connected = gmailConnected();
  if (connected && !connectedEmail) {
    connectedEmail = await accessToken()
      .then(token => get<{ emailAddress: string }>(token, "/profile"))
      .then(
        p => p.emailAddress,
        () => null
      );
  }
  return { available, connected, email: connected ? connectedEmail : null };
}

// Google's sign-in link; Google sends the user back to a one-time local
// address on this computer (127.0.0.1 only), which saves the key
export async function startGmailConnect(): Promise<{ ok: boolean; url?: string; message?: string }> {
  const client = gmailClient();
  if (!client) return { ok: false, message: "Gmail sign-in isn't set up in this copy of the app." };

  waiting?.close();
  const state = randomBytes(16).toString("hex");
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const code = url.searchParams.get("code");
    response.setHeader("content-type", "text/html; charset=utf-8");
    if (!code || url.searchParams.get("state") !== state) {
      response.end(
        PAGE(
          url.searchParams.get("error") === "access_denied"
            ? "Gmail was not connected. You can close this tab."
            : "Something went wrong. Close this tab and press Connect Gmail again."
        )
      );
      return;
    }
    try {
      const { port } = server.address() as { port: number };
      const token = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: client.id,
          client_secret: client.secret,
          redirect_uri: `http://127.0.0.1:${port}`,
          grant_type: "authorization_code"
        }),
        signal: AbortSignal.timeout(15000)
      });
      const body = (await token.json()) as { refresh_token?: string; scope?: string };
      if (!body.refresh_token || !String(body.scope ?? "").includes(SCOPE)) throw new Error("no access");
      await writeEnv({ GMAIL_REFRESH_TOKEN: body.refresh_token });
      connectedEmail = null;
      response.end(PAGE("✅ Gmail connected. You can close this tab and go back to the app."));
    } catch {
      response.end(
        PAGE(
          "Google didn't give read access. Close this tab and press Connect Gmail again (tick the Gmail box)."
        )
      );
    } finally {
      server.close();
      if (waiting === server) waiting = null;
    }
  });
  waiting = server;
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  // Unused links stop working after 10 minutes
  setTimeout(() => server.close(), 10 * 60_000).unref();

  const { port } = server.address() as { port: number };
  const consent = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  consent.search = new URLSearchParams({
    client_id: client.id,
    redirect_uri: `http://127.0.0.1:${port}`,
    response_type: "code",
    scope: SCOPE,
    access_type: "offline",
    prompt: "consent",
    state
  }).toString();
  return { ok: true, url: consent.toString() };
}

// Gives the access back to Google and forgets the key
export async function disconnectGmail(): Promise<{ ok: boolean }> {
  const token = process.env.GMAIL_REFRESH_TOKEN;
  if (token) {
    await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
      signal: AbortSignal.timeout(15000)
    }).catch(() => {});
  }
  await writeEnv({ GMAIL_REFRESH_TOKEN: "" });
  connectedEmail = null;
  return { ok: true };
}
