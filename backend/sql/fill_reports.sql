-- Table: how well forms were filled
--
-- In plain words: used to measure if the app is getting better.
--
-- How well each form was filled: every field's result after "Fill this
-- page" and again when the user presses Submit. Names, types and results
-- only, never the answers.
-- Safe to run more than once.

CREATE TABLE IF NOT EXISTS fill_reports (
    id TEXT PRIMARY KEY,
    host TEXT NOT NULL,
    url TEXT NOT NULL,
    -- [{label, type, required, outcome}]; outcome: filled | draft |
    -- already | empty | could_not_fill | corrected | by_you
    fields JSONB NOT NULL,
    -- [{label, type}]: on the page, but not recognised as a field
    unseen JSONB NOT NULL DEFAULT '[]',
    -- The user pressed Submit / Next: their own changes are included
    finished BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fill_reports_updated
ON fill_reports (updated_at DESC);
