import { pool } from "./connection.js";

// Undo send: applications the app sends by itself (standing approval
// or Manual's Apply) wait this long, listed on Today with Cancel
export const SEND_DELAY_MINUTES = 10;

// Auto-send queued but not sent yet (counts toward today's cap)
export async function waitingToSend(via?: "auto"): Promise<number> {
  const result = await pool.query(`
    SELECT COUNT(*)::int AS n FROM applications
    WHERE status = 'ready_for_review' AND form_data ? 'sendAt'
      AND ($1::text IS NULL OR form_data->>'sendVia' = $1)
  `, [via ?? null]);
  return Number(result.rows[0].n);
}

// Undo: the application stays ready; the user can still send it from
// Applications (Send) whenever they like
export async function cancelSend(id: number): Promise<{ ok: boolean }> {
  const result = await pool.query(`
    UPDATE applications
    SET form_data = (form_data - 'sendAt' - 'sendVia') || '{"sendCancelled": true}'::jsonb, updated_at = NOW()
    WHERE id = $1 AND form_data ? 'sendAt' AND status = 'ready_for_review'
  `, [id]);
  return { ok: result.rowCount === 1 };
}

// Applications waiting to be sent (Today, with Cancel)
export async function sendsWaiting(): Promise<{ id: number; company: string; title: string; sendAt: string }[]> {
  const result = await pool.query(`
    SELECT id, company_name AS company, title, form_data->>'sendAt' AS "sendAt"
    FROM applications
    WHERE status = 'ready_for_review' AND form_data ? 'sendAt'
    ORDER BY form_data->>'sendAt', id
  `);
  return result.rows.map(r => ({ ...r, id: Number(r.id) }));
}

