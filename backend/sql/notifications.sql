-- Tables: messages for the phone
--
-- In plain words: the messages the app sent, and the phones that get them.
--
-- Notifications for the phone view (and phone notifications): plain
-- short texts the app made, and the phones that asked to get them.
-- Safe to run more than once.

CREATE TABLE IF NOT EXISTS notifications (
    id SERIAL PRIMARY KEY,
    -- morning | ready | reply | sent | code | issue
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON notifications (created_at DESC);

-- A phone's push subscription (the browser's own address for it)
CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    keys JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
