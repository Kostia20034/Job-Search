import { pool } from "./database/connection.js";
import { isDemoAccount } from "./config/account.js";

// Settings the user changes in the web UI. Stored in the settings
// table (row "app") and laid over profile.json applicationInfo by
// loadProfile, so every module reads them the same way.

export type AppSettings = {
  dailyRun: {
    enabled: boolean;
    time: string;
    applications: number;
    preferredLocations: string[];
    // "app": the daily run picks and prepares jobs; "you": it only
    // finds them, and the user chooses on Today (Apply prepares one)
    pick: "app" | "you";
    // Jobs below this match score (after learning) are not picked; 0 = off
    minScore: number;
    // The daily run does not pick jobs posted longer ago than this; 0 = any age
    maxAgeDays: number;
  };
  autoSubmit: {
    greenhouse: boolean;
    workday: boolean;
    dailyCap: number;
    // Test mode: forms are filled, nothing is ever sent by the app or
    // the extension (auto-send, Manual's Apply, Workday Submit)
    testMode: boolean;
  };
};

export const DEFAULT_SETTINGS: AppSettings = {
  dailyRun: { enabled: true, time: "08:00", applications: 10, preferredLocations: ["Chicago", "Remote"], pick: "app", minScore: 50, maxAgeDays: 14 },
  autoSubmit: { greenhouse: true, workday: false, dailyCap: 10, testMode: false }
};

// How much the user lets the app do. A mode is a preset over the
// switches above; switches changed by hand make it "custom".
export type Mode = "autopilot" | "manual";
// workday null: the mode leaves "Press Submit on Workday" as it is. That
// switch is the user's own choice, never turned on by a mode, because it
// clicks Submit in the user's own browser.
export const MODES: Record<Mode, { pick: "app" | "you"; greenhouse: boolean; workday: boolean | null }> = {
  // Picks, fills and sends fully filled Greenhouse forms (standing approval)
  autopilot: { pick: "app", greenhouse: true, workday: null },
  // The user picks on Today (after Read more); Apply on a job is the
  // OK to fill and send that one job (approval via "choice")
  manual: { pick: "you", greenhouse: false, workday: false }
};

export function modeOf(settings: AppSettings): Mode | "custom" {
  const found = (Object.keys(MODES) as Mode[]).find(mode => {
    const preset = MODES[mode];
    return settings.dailyRun.pick === preset.pick &&
      settings.autoSubmit.greenhouse === preset.greenhouse &&
      (preset.workday === null || settings.autoSubmit.workday === preset.workday);
  });
  return found ?? "custom";
}

export function withMode(settings: AppSettings, mode: Mode): AppSettings {
  const preset = MODES[mode];
  return {
    dailyRun: { ...settings.dailyRun, pick: preset.pick },
    autoSubmit: { ...settings.autoSubmit, greenhouse: preset.greenhouse, workday: preset.workday ?? settings.autoSubmit.workday }
  };
}

// Saved overrides only (empty when nothing was changed in the UI)
export async function savedSettings(): Promise<Partial<AppSettings>> {
  try {
    const row = (await pool.query(`SELECT value FROM settings WHERE name = 'app'`)).rows[0];
    return row?.value ?? {};
  } catch {
    // Table not created yet: profile.json values apply
    return {};
  }
}

const clamp = (n: unknown, min: number, max: number, fallback: number) =>
  typeof n === "number" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;

// Checks every value; unknown keys are dropped
export function validSettings(input: any, base: AppSettings): AppSettings {
  const d = input?.dailyRun ?? {};
  const a = input?.autoSubmit ?? {};
  const time = typeof d.time === "string" && /^([01]?\d|2[0-3]):[0-5]\d$/.test(d.time) ? d.time : base.dailyRun.time;

  return {
    dailyRun: {
      enabled: typeof d.enabled === "boolean" ? d.enabled : base.dailyRun.enabled,
      time,
      applications: Math.round(clamp(d.applications, 0, 30, base.dailyRun.applications)),
      preferredLocations: Array.isArray(d.preferredLocations)
        ? d.preferredLocations.map(String).map((l: string) => l.trim().slice(0, 40)).filter(Boolean).slice(0, 10)
        : base.dailyRun.preferredLocations,
      pick: d.pick === "app" || d.pick === "you" ? d.pick : base.dailyRun.pick,
      minScore: Math.round(clamp(d.minScore, 0, 90, base.dailyRun.minScore)),
      maxAgeDays: Math.round(clamp(d.maxAgeDays, 0, 365, base.dailyRun.maxAgeDays))
    },
    autoSubmit: {
      greenhouse: typeof a.greenhouse === "boolean" ? a.greenhouse : base.autoSubmit.greenhouse,
      workday: typeof a.workday === "boolean" ? a.workday : base.autoSubmit.workday,
      dailyCap: Math.round(clamp(a.dailyCap, 0, 30, base.autoSubmit.dailyCap)),
      // Always on in the Demo account
      testMode: isDemoAccount() || (typeof a.testMode === "boolean" ? a.testMode : base.autoSubmit.testMode)
    }
  };
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await pool.query(`
    INSERT INTO settings (name, value) VALUES ('app', $1::jsonb)
    ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
  `, [JSON.stringify(settings)]);
}
