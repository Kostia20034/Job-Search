-- Table: questions the app missed
--
-- In plain words: a to-do list for the developer.
--
-- Fields the app missed: required fields left empty after filling,
-- questions sent to manual review, and answers the user filled by
-- hand in review. Labels, types and options only, never values.
-- `npm run issues` lists them grouped, for fixing the code.
-- Safe to run more than once.

CREATE TABLE IF NOT EXISTS field_issues (
    id SERIAL PRIMARY KEY,
    -- greenhouse | lever | workday | site
    platform TEXT NOT NULL,
    host TEXT NOT NULL,
    label TEXT NOT NULL,
    type TEXT,
    -- empty_after_fill | sensitive | no_options | ai_needs_input |
    -- fill_failed | missing_after_verify | user_filled
    reason TEXT NOT NULL,
    options TEXT[] NOT NULL DEFAULT '{}',
    application_id BIGINT,
    count INTEGER NOT NULL DEFAULT 1,
    first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (platform, host, label, reason)
);

CREATE INDEX IF NOT EXISTS idx_field_issues_last_seen
ON field_issues (last_seen DESC);
