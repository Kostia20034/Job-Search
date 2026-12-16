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


export type SendVia = "auto" | "choice" | "button";

export async function dueSends() {
  const { rows } = await pool.query<{ id: number; via: "auto" | "choice" }>(`
    SELECT id, form_data->>'sendVia' AS via FROM applications
    WHERE status = 'ready_for_review' AND form_data->>'sendVia' IN ('auto', 'choice')
      AND (form_data->>'sendAt')::timestamptz <= NOW()
    ORDER BY form_data->>'sendAt', id
  `);
  return rows.map(row => ({ id: Number(row.id), via: row.via }));
}

// A timer snapshot is not a claim. Cancel or a changed approval wins
// until this update, even while the job waits for a browser slot.
export async function claimSend(id: number, via: SendVia, standingAllowed: boolean) {
  if (via === "auto" && !standingAllowed) {
    await pool.query(`
      UPDATE applications SET form_data = form_data - 'sendAt' - 'sendVia', updated_at = NOW()
      WHERE id = $1 AND status = 'ready_for_review' AND form_data->>'sendVia' = 'auto'
        AND (form_data->>'sendAt')::timestamptz <= NOW()
    `, [id]);
    return;
  }
  // Approval and claim in one step; only ready or approved
  // applications can move to processing, so a row can never be
  // submitted twice.
  const claimed = await pool.query(`
    UPDATE applications
    SET status = 'processing',
        last_error = NULL,
        updated_at = NOW(),
        form_data = (form_data - 'sendAt' - 'sendVia') || jsonb_build_object('approval',
          jsonb_build_object('state', 'approved', 'approvedAt', NOW(), 'via', $3::text))
    WHERE id = $1 AND status = ANY($2::text[])
      AND ($3::text = 'button' OR (
        status = 'ready_for_review' AND form_data->>'sendVia' = $3::text
        AND (form_data->>'sendAt')::timestamptz <= NOW()))
    RETURNING application_url, company_name
  `, [id, ["ready_for_review", "approved"], via]);

  return claimed.rows[0];
}
