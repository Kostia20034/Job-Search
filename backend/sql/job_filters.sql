-- The user's job filters (Settings → "Which jobs I look for"), kept in
-- settings row 'job_filters' and applied by job_wanted() wherever jobs are
-- picked (ELIGIBLE_JOB_SQL). The filter values are read from the table,
-- never pasted into SQL. A missing row means every job. Safe to run more
-- than once.

-- The job list's field names, shortened to five fields
CREATE OR REPLACE FUNCTION job_field(category TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN category ILIKE '%software%' THEN 'Software'
    WHEN category ILIKE '%AI%' OR category ILIKE '%machine%' OR category ILIKE '%data%' THEN 'AI/ML/Data'
    WHEN category ILIKE '%hardware%' THEN 'Hardware'
    WHEN category ILIKE '%product%' THEN 'Product'
    WHEN category ILIKE '%quant%' THEN 'Quant'
    ELSE 'Other'
  END
$$;

-- A place in the U.S.: the country's name, or "City, ST". A job without a
-- place counts: where it is is not known.
CREATE OR REPLACE FUNCTION job_in_us(locations TEXT[]) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE AS $$
  SELECT cardinality(locations) = 0 OR EXISTS (
    SELECT 1 FROM unnest(locations) l
    WHERE l ~* '\y(United States|USA|US)\y|U\.S\.'
       OR upper(trim(split_part(l, ',', 2))) = ANY (string_to_array(
         'AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC', ' ')))
$$;

-- A word as a whole-word regex: no letter or digit right before or after
-- (so "sr" doesn't match "Israel" and "c++" works); special characters
-- escaped
CREATE OR REPLACE FUNCTION job_word(word TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT '(^|[^a-z0-9])' || regexp_replace(lower(trim(word)), '([.*+?^${}()|\[\]\\])', '\\\1', 'g') || '($|[^a-z0-9])'
$$;

CREATE OR REPLACE FUNCTION job_wanted(feed TEXT, category TEXT, title TEXT, locations TEXT[], raw JSONB)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  WITH f AS (SELECT COALESCE((SELECT value FROM settings WHERE name = 'job_filters'), '{}'::jsonb) AS v)
  SELECT
    -- Internships and/or new grad
    (NOT (f.v ? 'types') OR f.v->'types' ? feed)
    -- Fields (Software, AI/ML/Data, Hardware, Product, Quant)
    AND (NOT (f.v ? 'fields') OR f.v->'fields' ? job_field(category))
    -- Title has one of these words (none listed: any title)
    AND (jsonb_array_length(COALESCE(f.v->'titleWords', '[]')) = 0
         OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(f.v->'titleWords') w
                    WHERE trim(w) <> '' AND lower(title) ~ job_word(w)))
    -- Title has none of these words
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(f.v->'excludeWords', '[]')) w
                    WHERE trim(w) <> '' AND lower(title) ~ job_word(w))
    -- Only these places (none listed: anywhere); a job without a place stays
    AND (jsonb_array_length(COALESCE(f.v->'places', '[]')) = 0
         OR cardinality(locations) = 0
         OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(f.v->'places') p, unnest(locations) l
                    WHERE trim(p) <> '' AND l ILIKE '%' || trim(p) || '%'))
    -- Needs a visa sponsor: hide jobs that say they don't sponsor
    AND NOT (COALESCE((f.v->>'needSponsorship')::boolean, false)
             AND COALESCE(raw->>'sponsorship', '') ILIKE 'does not offer%')
    -- Degree: hide jobs that ask only for a higher one
    AND (COALESCE(f.v->>'degree', '') = ''
         OR jsonb_array_length(COALESCE(raw->'degrees', '[]')) = 0
         OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(raw->'degrees') d
                    WHERE (CASE WHEN d ILIKE 'bachelor%' THEN 1 WHEN d ILIKE 'master%' THEN 2 WHEN d ILIKE 'phd%' THEN 3 ELSE 1 END)
                       <= (CASE f.v->>'degree' WHEN 'PhD' THEN 3 WHEN 'Master''s' THEN 2 ELSE 1 END)))
  FROM f
$$;
