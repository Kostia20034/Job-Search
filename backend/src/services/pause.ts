import { pool } from "../database/connection.js";

// Pause: one switch that stops everything the app does by itself:
// preparing applications, the daily run, sending (waiting sends are
// held, not cancelled) and the extension's filling and Submit clicks.
// The user's own buttons (Send, Save & submit, I sent it) still work.
// Stored as settings row "paused"; resuming picks up where it stopped.

export async function isPaused(): Promise<boolean> {
  try {
    const row = (await pool.query(`SELECT value FROM settings WHERE name = 'paused'`)).rows[0];
    return row?.value?.on === true;
  } catch {
    return false;
  }
}

export async function setPaused(on: boolean): Promise<{ paused: boolean }> {
  await pool.query(`
    INSERT INTO settings (name, value) VALUES ('paused', $1::jsonb)
    ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
  `, [JSON.stringify({ on, at: new Date().toISOString() })]);
  return { paused: on };
}

export const PAUSED_MESSAGE = "Paused in the app: press Resume on Today to continue.";
