import { pool } from "./connection.js";

// How much of a form the app filled by itself, saved right after it
// filled (before the user touched anything): per page or Workday step
// in form_data.fill, { filled, total }. Greenhouse and Lever use the
// preparation's validation (filled / required). Shown in Stats, to see
// whether a fix helped.

type LoggedField = { type: string; empty: boolean };

export async function saveFill(applicationId: number | string, part: string, fields: LoggedField[]): Promise<void> {
  const counted = fields.filter(f => f && f.type !== "file");
  if (!counted.length) return;
  const filled = counted.filter(f => !f.empty).length;
  await pool.query(`
    UPDATE applications
    SET form_data = jsonb_set(COALESCE(form_data, '{}'::jsonb), '{fill}',
      COALESCE(form_data->'fill', '{}'::jsonb) || jsonb_build_object($2::text, jsonb_build_object('filled', $3::int, 'total', $4::int)))
    WHERE id = $1 AND status <> 'submitted'
  `, [applicationId, part.slice(0, 80) || "page", filled, counted.length]).catch(error =>
    console.error("Could not save the fill score:", error.message));
}

// 0-100, or null when unknown
export function fillPercent(formData: any): number | null {
  const parts = formData?.fill && typeof formData.fill === "object" ? Object.values(formData.fill) as { filled: number; total: number }[] : [];
  const total = parts.reduce((n, p) => n + (Number(p?.total) || 0), 0);
  if (total) return Math.round(100 * parts.reduce((n, p) => n + (Number(p?.filled) || 0), 0) / total);
  const v = formData?.validation;
  if (v && Number(v.required) > 0) return Math.min(100, Math.round(100 * Number(v.filled) / Number(v.required)));
  return null;
}

// Average per platform, per week (last 8 weeks)
export async function fillStats(): Promise<{ platform: string; week: string; percent: number; applications: number }[]> {
  const rows = (await pool.query(`
    SELECT application_url, form_data, to_char(date_trunc('week', created_at), 'YYYY-MM-DD') AS week
    FROM applications
    WHERE created_at > NOW() - INTERVAL '8 weeks' AND (form_data ? 'fill' OR form_data ? 'validation')
  `)).rows;
  const groups = new Map<string, number[]>();
  for (const r of rows) {
    const percent = fillPercent(r.form_data);
    if (percent === null) continue;
    const url = String(r.application_url);
    const platform = /greenhouse\.io/i.test(url) ? "greenhouse" : /lever\.co/i.test(url) ? "lever"
      : /myworkday/i.test(url) ? "workday" : /ashbyhq\.com/i.test(url) ? "ashby" : "site";
    const key = `${platform}|${r.week}`;
    groups.set(key, [...(groups.get(key) ?? []), percent]);
  }
  return [...groups].map(([key, list]) => {
    const [platform, week] = key.split("|") as [string, string];
    return { platform, week, percent: Math.round(list.reduce((a, b) => a + b, 0) / list.length), applications: list.length };
  }).sort((a, b) => a.platform.localeCompare(b.platform) || a.week.localeCompare(b.week));
}
