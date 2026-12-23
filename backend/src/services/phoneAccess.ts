/*
 * Opening the app on a phone
 *
 * In plain words: uses Tailscale, a private network between the user's own devices, so the phone
 * can reach the app and nobody else can.
 */

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { pool } from "../database/connection.js";

// The web UI on the user's phone through Tailscale: a private network
// of the user's own devices. "tailscale serve" passes
// https://<pc>.<tailnet>.ts.net (reachable only inside that network)
// to the local server; the server still listens on 127.0.0.1 only and
// every API call still needs the token.

const WINDOWS_PATH = "C:\\Program Files\\Tailscale\\tailscale.exe";
// The Mac app from the App Store or tailscale.com
const MAC_PATH = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
const PORT = Number(process.env.EXTENSION_API_PORT || 4317);

// The PC's Tailscale name, once phone access is on (settings table)
let phoneHost: string | null = null;

// Reads the saved phone address when the app starts
export async function loadPhoneHost(): Promise<void> {
  const result = await pool.query(`SELECT value FROM settings WHERE name = 'phone_host'`).catch(() => null);
  const value = result?.rows[0]?.value;
  phoneHost = typeof value === "string" ? value : null;
}

// A request for the UI from the phone (Host header)
export function isPhoneHost(host: string): boolean {
  return phoneHost !== null && (host === phoneHost || host === `${phoneHost}:443`);
}

// Runs the Tailscale program and returns what it said
function tailscale(args: string[], timeout = 20000): Promise<{ ok: boolean; out: string }> {
  const bin = existsSync(WINDOWS_PATH) ? WINDOWS_PATH : existsSync(MAC_PATH) ? MAC_PATH : "tailscale";
  return new Promise(resolve => {
    execFile(bin, args, { timeout, windowsHide: true }, (error, stdout, stderr) =>
      resolve({ ok: !error, out: `${stdout}${stderr}`.trim() })
    );
  });
}

// How far the phone setup is
export type PhoneStatus = {
  installed: boolean;
  signedIn: boolean;
  host: string | null;
  on: boolean;
  message?: string;
};

// Is Tailscale installed, signed in and switched on for the app?
export async function phoneStatus(): Promise<PhoneStatus> {
  const status = await tailscale(["status", "--json"], 8000);
  if (!status.ok && /ENOENT|not recognized|not found/i.test(status.out || "ENOENT")) {
    return { installed: false, signedIn: false, host: null, on: false };
  }
  let host: string | null = null;
  let signedIn = false;
  try {
    const json = JSON.parse(status.out);
    signedIn = json.BackendState === "Running";
    host = String(json.Self?.DNSName ?? "").replace(/\.$/, "") || null;
  } catch {
    // Not JSON: Tailscale is installed but not running
  }
  return { installed: true, signedIn, host, on: Boolean(host && host === phoneHost) };
}

// Turns phone access on: serve the UI in the private network, remember the name
export async function enablePhone(): Promise<PhoneStatus> {
  const status = await phoneStatus();
  if (!status.installed) return { ...status, message: "Install Tailscale first." };
  if (!status.signedIn || !status.host)
    return { ...status, message: "Open Tailscale on this PC and sign in first." };

  const serve = await tailscale(["serve", "--bg", String(PORT)]);
  if (!serve.ok) {
    // Usually: HTTPS is not turned on for the network yet (the output has the link)
    const link = serve.out.match(/https:\/\/login\.tailscale\.com\/\S+/)?.[0];
    return {
      ...status,
      message: link
        ? `Turn on HTTPS for your Tailscale network here, then press the button again: ${link}`
        : `Tailscale said: ${serve.out.slice(0, 300)}`
    };
  }

  await pool.query(
    `
    INSERT INTO settings (name, value) VALUES ('phone_host', $1::jsonb)
    ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value
  `,
    [JSON.stringify(status.host)]
  );
  phoneHost = status.host;
  return { ...status, on: true };
}
