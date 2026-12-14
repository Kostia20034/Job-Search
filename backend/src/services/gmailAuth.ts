import "dotenv/config";
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

// One-time setup for reading verification codes from Gmail.
// Needs GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET (an OAuth client
// of type "Desktop app") in .env. Opens Google's consent page for
// read-only Gmail access and saves GMAIL_REFRESH_TOKEN to .env.
// The token is never printed.
//
// Run from backend/: node --import tsx src/services/gmailAuth.ts

const SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

const clientId = process.env.GMAIL_CLIENT_ID;
const clientSecret = process.env.GMAIL_CLIENT_SECRET;

if (!clientId || !clientSecret) {
  throw new Error("Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in .env first");
}

const state = randomBytes(16).toString("hex");

// Replaces or adds one line of .env
function saveToEnv(name: string, value: string): void {
  const lines = readFileSync(".env", "utf8").split(/\r?\n/)
    .filter(line => !line.startsWith(`${name}=`));

  while (lines.length && lines[lines.length - 1] === "") lines.pop();

  lines.push(`${name}=${value}`, "");
  writeFileSync(".env", lines.join("\n"));
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const code = url.searchParams.get("code");

  if (!code || url.searchParams.get("state") !== state) {
    response.end("No authorization code. Close this tab and run the script again.");
    return;
  }

  const address = server.address() as { port: number };

  const token = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: `http://127.0.0.1:${address.port}`,
      grant_type: "authorization_code"
    })
  });

  const body = await token.json() as { refresh_token?: string; error?: string };

  if (!body.refresh_token) {
    response.end("Google returned no refresh token. Close this tab and run the script again.");
    console.error(`Failed: ${body.error ?? token.status}`);
  } else {
    saveToEnv("GMAIL_REFRESH_TOKEN", body.refresh_token);
    response.end("Gmail connected. You can close this tab.");
    console.log("Saved GMAIL_REFRESH_TOKEN to .env. Restart the bot.");
  }

  server.close();
});

// Local only, on a free port
server.listen(0, "127.0.0.1", () => {
  const { port } = server.address() as { port: number };

  const consent = new URL("https://accounts.google.com/o/oauth2/v2/auth");

  consent.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: `http://127.0.0.1:${port}`,
    response_type: "code",
    scope: SCOPE,
    access_type: "offline",
    prompt: "consent",
    state
  }).toString();

  console.log("Open this link, sign in with your Gmail and allow read access:\n");
  console.log(consent.toString());
});
