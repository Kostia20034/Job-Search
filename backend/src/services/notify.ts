/*
 * Notifications on the phone
 *
 * In plain words: sends short messages to the user's phone, such as "3 new jobs" or "a company
 * replied".
 */

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import webpush from "web-push";
import { pool } from "../database/connection.js";
import { writeEnv } from "../api/keysApi.js";

// Phone notifications: each one is saved (the phone view lists them) and
// pushed to every phone that turned notifications on. Texts are short
// and plain: company, job title, counts; never answers, codes or emails.

export type NotificationKind = "morning" | "reply";

const SQL_FILE = fileURLToPath(new URL("../../sql/notifications.sql", import.meta.url));

// Creates the tables for notifications when they don't exist yet
export async function ensureNotifications(): Promise<void> {
  await pool.query(await readFile(SQL_FILE, "utf8"));
}

// This install's own push keys (VAPID), made once and kept in .env
async function vapid(): Promise<{ publicKey: string; privateKey: string }> {
  let publicKey = process.env.VAPID_PUBLIC_KEY ?? "";
  let privateKey = process.env.VAPID_PRIVATE_KEY ?? "";
  if (!publicKey || !privateKey) {
    ({ publicKey, privateKey } = webpush.generateVAPIDKeys());
    await writeEnv({ VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey });
  }
  return { publicKey, privateKey };
}

// The key a phone needs to accept messages from this app
export async function pushPublicKey(): Promise<string> {
  return (await vapid()).publicKey;
}

// Remembers a phone that turned notifications on
export async function addPushSubscription(input: any): Promise<{ ok: boolean }> {
  const endpoint = String(input?.endpoint ?? "");
  const keys = input?.keys;
  if (!/^https:\/\//.test(endpoint) || typeof keys?.p256dh !== "string" || typeof keys?.auth !== "string")
    return { ok: false };
  await pool.query(
    `
    INSERT INTO push_subscriptions (endpoint, keys) VALUES ($1, $2::jsonb)
    ON CONFLICT (endpoint) DO UPDATE SET keys = EXCLUDED.keys
  `,
    [endpoint, JSON.stringify({ p256dh: keys.p256dh, auth: keys.auth })]
  );
  return { ok: true };
}

// Forgets a phone that turned them off
export async function removePushSubscription(endpoint: string): Promise<{ ok: boolean }> {
  await pool.query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [endpoint]);
  return { ok: true };
}

// The newest messages, for the phone screen
export async function listNotifications(limit = 50) {
  return (
    await pool.query(
      `SELECT id, kind, title, body, created_at AS "createdAt" FROM notifications ORDER BY created_at DESC LIMIT $1`,
      [limit]
    )
  ).rows;
}

// Saves it and pushes it to the phones; never throws (a failed
// notification never stops the work that caused it)
export async function notify(kind: NotificationKind, title: string, body = ""): Promise<void> {
  try {
    await pool.query(`INSERT INTO notifications (kind, title, body) VALUES ($1, $2, $3)`, [
      kind,
      title.slice(0, 120),
      body.slice(0, 400)
    ]);
    await pool.query(`DELETE FROM notifications WHERE created_at < NOW() - INTERVAL '60 days'`);

    const subscriptions = (await pool.query(`SELECT endpoint, keys FROM push_subscriptions`)).rows;
    if (!subscriptions.length) return;
    const { publicKey, privateKey } = await vapid();
    webpush.setVapidDetails("https://kostia20034.github.io", publicKey, privateKey);
    const payload = JSON.stringify({ title, body, kind });
    await Promise.all(
      subscriptions.map(async s => {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: 24 * 3600 });
        } catch (error: any) {
          // The phone turned notifications off or the subscription expired
          if (error?.statusCode === 404 || error?.statusCode === 410)
            await removePushSubscription(s.endpoint);
          else console.error("Phone notification failed:", error?.statusCode ?? error?.message ?? error);
        }
      })
    );
  } catch (error) {
    console.error("Notification failed:", error instanceof Error ? error.message : error);
  }
}
