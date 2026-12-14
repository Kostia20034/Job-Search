-- App settings changed in the web UI (daily run, auto-submit). They
-- override the same keys in profile.json applicationInfo. Safe to
-- run more than once.

CREATE TABLE IF NOT EXISTS settings (
    name TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
