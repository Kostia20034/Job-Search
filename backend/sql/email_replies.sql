-- Company replies found in the admin's Gmail (read-only), one row
-- per checked email. Only the Gmail message ID, the matched
-- submission, the label and the date are kept: never the email's
-- content, subject or links. Safe to run more than once.

CREATE TABLE IF NOT EXISTS email_replies (
    message_id TEXT PRIMARY KEY,
    submission_id INTEGER REFERENCES submissions(id) ON DELETE SET NULL,
    -- confirmation | assessment | interview | rejected | offer | unknown
    outcome TEXT NOT NULL,
    sender_domain TEXT,
    received_at TIMESTAMPTZ NOT NULL,
    checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_replies_received_at
ON email_replies (received_at DESC);

-- Company named in the sender, only for replies not matched to a
-- submission (jobs applied to outside the app)
ALTER TABLE email_replies ADD COLUMN IF NOT EXISTS company_hint TEXT;

-- Tests only: the last day to take it, when the email says ("within 7
-- days", "by March 5"). Only the date is kept, never the email
ALTER TABLE email_replies ADD COLUMN IF NOT EXISTS deadline TIMESTAMPTZ;
