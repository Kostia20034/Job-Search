-- The filter bar on Today (job type, place, keyword; the date is applied by
-- the Today list), kept in settings row 'job_filters' and applied by
-- job_wanted() wherever jobs are picked (ELIGIBLE_JOB_SQL). The filter
-- values are read from the table, never pasted into SQL. A missing row
-- means every job. Safe to run more than once.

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

-- placeMatch: the typed place and its other spelling (src/filters/jobFilters.ts:
-- "Illinois" also "il"), as whole words; remote: also jobs whose place says
-- remote.
-- keyword: the title contains it; without one, titleWords (whole words,
-- software jobs by default).
CREATE OR REPLACE FUNCTION job_wanted(feed TEXT, category TEXT, title TEXT, locations TEXT[], raw JSONB)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  WITH f AS (SELECT COALESCE((SELECT value FROM settings WHERE name = 'job_filters'), '{}'::jsonb) AS v)
  SELECT
    -- Internships and/or new grad
    (NOT (f.v ? 'types') OR f.v->'types' ? feed)
    -- Keyword in the title, else the usual title words (none: any title)
    AND (CASE WHEN trim(COALESCE(f.v->>'keyword', '')) <> ''
      THEN strpos(lower(title), lower(trim(f.v->>'keyword'))) > 0
      ELSE jsonb_array_length(COALESCE(f.v->'titleWords', '[]')) = 0
           OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(f.v->'titleWords') w
                      WHERE trim(w) <> '' AND lower(title) ~ job_word(w))
    END)
    -- A place and/or remote (neither: anywhere); a job without a place stays
    AND ((jsonb_array_length(COALESCE(f.v->'placeMatch', '[]')) = 0 AND NOT COALESCE((f.v->>'remote')::boolean, false))
         OR cardinality(locations) = 0
         OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(f.v->'placeMatch', '[]')) p, unnest(locations) l
                    WHERE trim(p) <> '' AND lower(l) ~ job_word(p))
         OR (COALESCE((f.v->>'remote')::boolean, false)
             AND EXISTS (SELECT 1 FROM unnest(locations) l WHERE l ~* '\yremote\y')))
  FROM f
$$;
