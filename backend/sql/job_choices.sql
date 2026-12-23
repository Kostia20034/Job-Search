-- Table: what the user decided about a job
--
-- In plain words: Apply, Later or "Not for me".
--
-- The user's choices on the Today screen: apply, later (saved, shown
-- again) and skip ("Not for me": hidden, restorable).
-- Safe to run more than once.

CREATE TABLE IF NOT EXISTS job_choices (
    job_id TEXT PRIMARY KEY,
    choice TEXT NOT NULL,
    company_name TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 'later' added 2026-12-14
ALTER TABLE job_choices DROP CONSTRAINT IF EXISTS job_choices_choice_check;
ALTER TABLE job_choices ADD CONSTRAINT job_choices_choice_check CHECK (choice IN ('apply', 'later', 'skip'));
