-- Table: every application that was sent
--
-- In plain words: a permanent logbook. Nothing is ever deleted from it when
-- other tables are cleaned up.
--
-- Permanent history of submitted applications.
-- Filled automatically by a trigger whenever an application becomes
-- 'submitted' (thanks page, a confirmation email, or the user's "I sent it"),
-- so cleaning up the applications table never loses this history.
-- Safe to run more than once.

CREATE TABLE IF NOT EXISTS submissions (
    id SERIAL PRIMARY KEY,
    application_url TEXT NOT NULL UNIQUE,
    job_id TEXT,
    company_name TEXT NOT NULL,
    title TEXT NOT NULL,
    platform TEXT NOT NULL,
    submitted_at TIMESTAMPTZ NOT NULL,
    -- button (Send in the app; "telegram" in older rows) | auto | choice | extension | review | user | email
    via TEXT,
    confirmation_url TEXT,
    -- applied | assessment | interview | rejected | offer (from Gmail replies)
    outcome TEXT NOT NULL DEFAULT 'applied',
    outcome_updated_at TIMESTAMPTZ,
    notes TEXT,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_submissions_submitted_at
ON submissions (submitted_at DESC);

CREATE OR REPLACE FUNCTION record_submission() RETURNS trigger AS $$
BEGIN
  IF NEW.status = 'submitted' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'submitted') THEN
    INSERT INTO submissions (
      application_url, job_id, company_name, title, platform,
      submitted_at, via, confirmation_url
    ) VALUES (
      NEW.application_url,
      NEW.job_id,
      NEW.company_name,
      NEW.title,
      CASE
        WHEN NEW.application_url ILIKE 'https://%greenhouse.io/%' THEN 'greenhouse'
        WHEN NEW.application_url ILIKE 'https://%lever.co/%' THEN 'lever'
        WHEN NEW.application_url ILIKE 'https://%myworkdayjobs.com/%' THEN 'workday'
        ELSE 'other'
      END,
      COALESCE(NEW.submitted_at, NOW()),
      COALESCE(NEW.form_data->'submission'->>'via', NEW.form_data->'approval'->>'via'),
      NEW.form_data->'submission'->>'confirmationUrl'
    )
    ON CONFLICT (application_url) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_record_submission ON applications;

CREATE TRIGGER trg_record_submission
AFTER INSERT OR UPDATE OF status ON applications
FOR EACH ROW EXECUTE FUNCTION record_submission();

-- Backfill applications submitted before this table existed
INSERT INTO submissions (
  application_url, job_id, company_name, title, platform,
  submitted_at, via, confirmation_url
)
SELECT
  application_url, job_id, company_name, title,
  CASE
    WHEN application_url ILIKE 'https://%greenhouse.io/%' THEN 'greenhouse'
    WHEN application_url ILIKE 'https://%lever.co/%' THEN 'lever'
    WHEN application_url ILIKE 'https://%myworkdayjobs.com/%' THEN 'workday'
    ELSE 'other'
  END,
  COALESCE(submitted_at, updated_at),
  COALESCE(form_data->'submission'->>'via', form_data->'approval'->>'via'),
  form_data->'submission'->>'confirmationUrl'
FROM applications
WHERE status = 'submitted'
ON CONFLICT (application_url) DO NOTHING;
