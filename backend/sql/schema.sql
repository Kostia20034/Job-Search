-- The main tables: jobs and applications
--
-- In plain words: a database keeps information in tables, like sheets in a
-- spreadsheet. This file creates the two most important ones: the
-- jobs that were found, and the applications the user is working on.

CREATE TABLE IF NOT EXISTS jobs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    -- GitHub identity
    source_feed TEXT NOT NULL
        CHECK (source_feed IN ('internships', 'newGrad')),
    external_id TEXT NOT NULL,

    -- Job information
    company_name TEXT NOT NULL,
    title TEXT NOT NULL,
    category TEXT,
    locations TEXT[] NOT NULL DEFAULT '{}',
    application_url TEXT NOT NULL,

    -- Status
    active BOOLEAN NOT NULL,
    is_visible BOOLEAN NOT NULL,

    -- Timestamps
    posted_at TIMESTAMPTZ,
    source_updated_at TIMESTAMPTZ,
    first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Original GitHub record
    raw_data JSONB,

    -- Job description and analysis
    description TEXT,
    description_source TEXT,
    raw_page_text TEXT,
    description_fetched_at TIMESTAMPTZ,
    description_failed_at TIMESTAMPTZ,
    job_analysis JSONB,
    analysis_failed_at TIMESTAMPTZ,

    -- Prevent duplicate imports
    UNIQUE (source_feed, external_id)
);

-- Speed up retrieval of relevant open jobs
CREATE INDEX IF NOT EXISTS idx_jobs_open
ON jobs (posted_at DESC)
WHERE active = TRUE AND is_visible = TRUE;

-- One row per application.
-- status: queued | processing | ready_for_review | manual_review |
--         approved | submitted | failed | job_closed
-- form_data: questions, answers (with source and filled flag),
--            unresolved fields, validation, approval, submission
CREATE TABLE IF NOT EXISTS applications (
    id SERIAL PRIMARY KEY,
    job_id TEXT NOT NULL UNIQUE,
    company_name TEXT NOT NULL,
    title TEXT NOT NULL,
    application_url TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'queued',
    attempts INTEGER NOT NULL DEFAULT 0,
    form_data JSONB NOT NULL DEFAULT '{}'::jsonb,
    last_error TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    submitted_at TIMESTAMPTZ
);

-- Speed up queue claiming
CREATE INDEX IF NOT EXISTS idx_applications_queue
ON applications (status, created_at);
