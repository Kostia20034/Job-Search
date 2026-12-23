-- Table: accounts on Workday
--
-- In plain words: Workday needs an account for each company. The passwords
-- are encrypted (scrambled) before they are saved.
--
-- Workday accounts the app created for the user, one per company
-- site (host). Passwords are encrypted with AES-256-GCM using
-- CREDENTIALS_KEY from .env (src/services/credentials.ts); they
-- are never logged or shown. Safe to run more than once.

CREATE TABLE IF NOT EXISTS workday_accounts (
    host TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    password_encrypted TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
