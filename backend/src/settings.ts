import { pool } from "./database/connection.js";

// Settings the user changes in the web UI. Stored in the settings
// table (row "app") and laid over profile.json applicationInfo by
// loadProfile, so every module reads them the same way.

export type AppSettings = {
  dailyRun: {
    enabled: boolean;
    time: string;
    applications: number;
    // Jobs below this match score (share of the job's skills on the
    // resume) are not picked; 0 = off
    minScore: number;
    // The daily run does not pick jobs posted longer ago than this; 0 = any age
    maxAgeDays: number;
  };
};

export const DEFAULT_SETTINGS: AppSettings = {
  dailyRun: { enabled: true, time: "08:00", applications: 10, minScore: 50, maxAgeDays: 14 }
};

// Saved overrides only (empty when nothing was changed in the UI). An
// older copy may still hold autoSend: validSettings drops it, since the
// app never sends applications by itself.
export async function savedSettings(): Promise<any> {
  try {
    const { rows } = await pool.query(`SELECT value FROM settings WHERE name = 'app'`);
    return rows[0]?.value ?? {};
  } catch (error) {
    // Table not created yet, or the database is down: profile.json values apply
    if ((error as { code?: string })?.code !== "42P01") console.error("Settings could not be read:", error instanceof Error ? error.message : error);
    return {};
  }
}

const clamp = (n: unknown, min: number, max: number, fallback: number) =>
  typeof n === "number" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;

// Checks every value; unknown keys are dropped
export function validSettings(input: any, base: AppSettings): AppSettings {
  const d = input?.dailyRun ?? {};
  const time = typeof d.time === "string" && /^([01]?\d|2[0-3]):[0-5]\d$/.test(d.time) ? d.time : base.dailyRun.time;

  return {
    dailyRun: {
      enabled: typeof d.enabled === "boolean" ? d.enabled : base.dailyRun.enabled,
      time,
      applications: Math.round(clamp(d.applications, 0, 30, base.dailyRun.applications)),
      minScore: Math.round(clamp(d.minScore, 0, 90, base.dailyRun.minScore)),
      maxAgeDays: Math.round(clamp(d.maxAgeDays, 0, 365, base.dailyRun.maxAgeDays))
    }
  };
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await pool.query(`
    INSERT INTO settings (name, value) VALUES ('app', $1::jsonb)
    ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
  `, [JSON.stringify(settings)]);
}
