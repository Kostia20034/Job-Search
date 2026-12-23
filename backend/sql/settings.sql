-- Table: settings
--
-- In plain words: things the app has to remember between restarts.
--
-- One row per setting, for example 'job_filters' (the search on Today),
-- 'job_check' and 'email_check' (when each last ran) and 'phone_host'.
-- Safe to run more than once.

CREATE TABLE IF NOT EXISTS settings (
    name TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
