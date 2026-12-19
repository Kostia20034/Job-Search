import { pool } from "./database/connection.js";

// Settings the user changes in the web UI. Stored in the settings
// table (row "app") and laid over profile.json applicationInfo by
// loadProfile, so every module reads them the same way.

export type AppSettings = {
  dailyRun: {
    enabled: boolean;
    time: string;
    applications: number;
    preferredLocations: string[];
    // Jobs below this match score are not picked; 0 = off
    minScore: number;
    // The daily run does not pick jobs posted longer ago than this; 0 = any age
    maxAgeDays: number;
  };
  // The user's standing approval, one switch: finished Greenhouse
  // applications are sent and Workday's Submit is pressed. Off: the app
  // sends nothing by itself, also not after Apply.
  autoSend: boolean;
};

// Most the app sends by itself per day, on each platform
export const AUTO_SEND_CAP = 10;

export const DEFAULT_SETTINGS: AppSettings = {
  dailyRun: { enabled: true, time: "08:00", applications: 10, preferredLocations: ["Chicago", "Remote"], minScore: 50, maxAgeDays: 14 },
  autoSend: false
};

// Copies from before the one switch (modes, a switch per platform, test
// mode, pause): on only when everything it now covers was already on, so
// an update never starts sending something the user had not allowed.
export function autoSendFrom(saved: any, profileInfo: any, paused: boolean): boolean {
  if (typeof saved?.autoSend === "boolean") return saved.autoSend;
  if (typeof profileInfo?.autoSend === "boolean") return profileInfo.autoSend;
  const old = { ...profileInfo?.autoSubmit, ...saved?.autoSubmit };
  const pick = saved?.dailyRun?.pick ?? profileInfo?.dailyRun?.pick;
  return old.greenhouse === true && old.workday === true && old.testMode !== true && pick !== "you" && !paused;
}

// Saved overrides only (empty when nothing was changed in the UI), and
// whether an older version was left paused
export async function savedSettings(): Promise<{ saved: any; paused: boolean }> {
  try {
    const { rows } = await pool.query(`SELECT name, value FROM settings WHERE name IN ('app', 'paused')`);
    const value = (name: string) => rows.find(r => r.name === name)?.value;
    return { saved: value("app") ?? {}, paused: value("paused")?.on === true };
  } catch (error) {
    // Table not created yet: profile.json values apply. Any other
    // failure must not look like "sending is allowed"
    if ((error as { code?: string })?.code === "42P01") return { saved: {}, paused: false };
    return { saved: { autoSend: false }, paused: false };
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
      preferredLocations: Array.isArray(d.preferredLocations)
        ? d.preferredLocations.map(String).map((l: string) => l.trim().slice(0, 40)).filter(Boolean).slice(0, 10)
        : base.dailyRun.preferredLocations,
      minScore: Math.round(clamp(d.minScore, 0, 90, base.dailyRun.minScore)),
      maxAgeDays: Math.round(clamp(d.maxAgeDays, 0, 365, base.dailyRun.maxAgeDays))
    },
    autoSend: typeof input?.autoSend === "boolean" ? input.autoSend : base.autoSend
  };
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await pool.query(`
    INSERT INTO settings (name, value) VALUES ('app', $1::jsonb)
    ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
  `, [JSON.stringify(settings)]);
}
