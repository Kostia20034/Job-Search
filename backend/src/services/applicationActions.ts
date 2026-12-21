import { pool } from "../database/connection.js";

// What the app does with an application when the user presses a button
// in the web UI (Try again, "I sent it", "Not sent"). The app never
// sends applications: the user submits in their own browser.

// startWorker runs the preparation queue (used by Retry)
// Only failed runs that never clicked submit go back to the queue
async function requeueFailed(id: number) {
  return pool.query(`
    UPDATE applications
    SET status = 'queued', last_error = NULL, updated_at = NOW()
    WHERE id = $1 AND status = 'failed'
      AND NOT COALESCE(form_data->'submission' ? 'clickedAt', FALSE)
    RETURNING company_name
  `, [id]);
}

// The user confirms no confirmation email arrived: the unconfirmed
// attempt is kept in history and the application can be sent again
async function reopenNotSent(id: number) {
  return pool.query(`
    UPDATE applications
    SET status = 'approved',
        last_error = NULL,
        updated_at = NOW(),
        form_data = (form_data - 'submission') || jsonb_build_object(
          'previousSubmissions',
          COALESCE(form_data->'previousSubmissions', '[]'::jsonb) || jsonb_build_array(form_data->'submission')
        )
    WHERE id = $1 AND status = 'failed'
      AND COALESCE(form_data->'submission' ? 'clickedAt', FALSE)
    RETURNING id
  `, [id]);
}

// The user sent an extension application (Workday, Lever, company
// site) in their own browser but the thanks page was not seen: their
// word in the web UI ("I sent it") is the confirmation
async function markSentByUser(id: number) {
  return pool.query(`
    UPDATE applications
    SET status = 'submitted',
        submitted_at = NOW(),
        last_error = NULL,
        updated_at = NOW(),
        form_data = COALESCE(form_data, '{}'::jsonb) || jsonb_build_object(
          'approval', jsonb_build_object('state', 'approved', 'approvedAt', NOW(), 'via', 'user'),
          'submission', jsonb_build_object('confirmedAt', NOW(), 'via', 'user')
        )
    WHERE id = $1 AND status IN ('manual_review', 'ready_for_review', 'approved', 'failed')
    RETURNING id
  `, [id]);
}

let startWorkerRef: () => void = () => {};

// The preparation queue, started again by Retry
export function setStartWorker(start: () => void) {
  startWorkerRef = start;
}

// Buttons in the web UI's Applications screen
export async function applicationAction(
  action: "retry" | "not-sent" | "sent",
  id: number
): Promise<{ ok: boolean; message: string }> {
  const found = await pool.query("SELECT 1 FROM applications WHERE id = $1", [id]);
  if (!found.rowCount) return { ok: false, message: "Application not found." };

  if (action === "retry") {
    const requeued = await requeueFailed(id);
    if (!requeued.rowCount) return { ok: false, message: "This one can't be retried." };
    startWorkerRef();
    return { ok: true, message: "Back in the queue: I'll prepare it again." };
  }

  if (action === "not-sent") {
    const reopened = await reopenNotSent(id);
    return reopened.rowCount
      ? { ok: true, message: "Noted: it was not sent. Open it in your browser to send it." }
      : { ok: false, message: "Not available for this application." };
  }

  // The user sent it in their own browser (Greenhouse too, after "Open
  // & fill"), but the thanks page was not seen
  if (action === "sent") {
    const sent = await markSentByUser(id);
    return sent.rowCount
      ? { ok: true, message: "Recorded as sent." }
      : { ok: false, message: "Not available for this application." };
  }

  return { ok: false, message: "The app does not send applications: open it and press Submit in your browser." };
}
