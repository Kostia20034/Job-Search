-- The search for jobs
--
-- In plain words: small functions inside the database that decide whether a
-- job fits what the user is looking for.
--
-- The filter bar on Today (job type, place, keyword; the date is applied by
-- the Today list), kept in settings row 'job_filters' and applied by
-- job_wanted() wherever jobs are picked (ELIGIBLE_JOB_SQL). The filter
-- values are read from the table, never pasted into SQL. A missing row
-- means every job. Safe to run more than once.

-- A place in the U.S.: the country's name, "City, ST" (also "County, City, ST"
-- and "City, State"), a state alone, or a big city's short name as the job
-- lists write it ("NYC", "SF", "LA"). A job without a place counts: where it
-- is is not known. "City, Georgia" doesn't count: it can be the country.
CREATE OR REPLACE FUNCTION job_in_us(locations TEXT[]) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE AS $$
  WITH states AS (SELECT string_to_array(
    'alabama,alaska,arizona,arkansas,california,colorado,connecticut,delaware,florida,georgia,hawaii,idaho,illinois,indiana,iowa,kansas,kentucky,louisiana,maine,maryland,massachusetts,michigan,minnesota,mississippi,missouri,montana,nebraska,nevada,new hampshire,new jersey,new mexico,new york,north carolina,north dakota,ohio,oklahoma,oregon,pennsylvania,rhode island,south carolina,south dakota,tennessee,texas,utah,vermont,virginia,washington,west virginia,wisconsin,wyoming,district of columbia', ',') AS names)
  SELECT cardinality(locations) = 0 OR EXISTS (
    SELECT 1 FROM states, unnest(locations) l, LATERAL (SELECT lower(trim(regexp_replace(l, '^.*,', ''))) AS last) x
    WHERE l ~* '\y(United States|USA|US)\y|U\.S\.'
       OR (l LIKE '%,%' AND upper(replace(last, '.', '')) = ANY (string_to_array(
         'AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC', ' ')))
       OR (l LIKE '%,%' AND last = ANY (names) AND last <> 'georgia')
       OR lower(trim(l)) = ANY (names || ARRAY['nyc', 'new york city', 'sf', 'south sf', 'san francisco', 'la', 'los angeles', 'dc', 'washington dc']))
$$;

-- A word as a whole-word regex: no letter or digit right before or after
-- (so "sr" doesn't match "Israel" and "c++" works); special characters
-- escaped
CREATE OR REPLACE FUNCTION job_word(word TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT '(^|[^a-z0-9])' || regexp_replace(lower(trim(word)), '([.*+?^${}()|\[\]\\])', '\\\1', 'g') || '($|[^a-z0-9])'
$$;

-- One entry of placeMatch (placeWords in src/filters/jobFilters.ts) as a
-- regex: ", il" is a state's code after a comma (never the "in" of "Remote in
-- USA"), "=la" the whole place, anything else whole words.
CREATE OR REPLACE FUNCTION job_place(entry TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN entry ~ '^, [a-z]{2}$' THEN entry || '($|[^a-z0-9])'
              WHEN entry ~ '^=[a-z]+$' THEN '^' || substr(entry, 2) || '$'
              ELSE job_word(entry) END
$$;

-- placeMatch: the typed place and its other spellings; remote: also jobs
-- whose place says remote.
-- keyword: the title has every word of it, in any order (one or two letters,
-- like "ai", only as a whole word); without one, titleWords (whole words,
-- software jobs by default).
CREATE OR REPLACE FUNCTION job_wanted(feed TEXT, category TEXT, title TEXT, locations TEXT[], raw JSONB)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  WITH f AS (SELECT COALESCE((SELECT value FROM settings WHERE name = 'job_filters'), '{}'::jsonb) AS v)
  SELECT
    -- Internships and/or new grad
    (NOT (f.v ? 'types') OR f.v->'types' ? feed)
    -- Keyword in the title, else the usual title words (none: any title)
    AND (CASE WHEN trim(COALESCE(f.v->>'keyword', '')) <> ''
      THEN NOT EXISTS (SELECT 1 FROM regexp_split_to_table(lower(f.v->>'keyword'), '[\s,]+') w
                       WHERE w <> '' AND NOT CASE WHEN length(w) <= 2 THEN lower(title) ~ job_word(w)
                                                  ELSE strpos(lower(title), w) > 0 END)
      ELSE jsonb_array_length(COALESCE(f.v->'titleWords', '[]')) = 0
           OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(f.v->'titleWords') w
                      WHERE trim(w) <> '' AND lower(title) ~ job_word(w))
    END)
    -- A place and/or remote (neither: anywhere); a job without a place stays
    AND ((jsonb_array_length(COALESCE(f.v->'placeMatch', '[]')) = 0 AND NOT COALESCE((f.v->>'remote')::boolean, false))
         OR cardinality(locations) = 0
         OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(f.v->'placeMatch', '[]')) p, unnest(locations) l
                    WHERE trim(p) <> '' AND lower(trim(l)) ~ job_place(p))
         OR (COALESCE((f.v->>'remote')::boolean, false)
             AND EXISTS (SELECT 1 FROM unnest(locations) l WHERE l ~* '\yremote\y')))
  FROM f
$$;

-- Which of a job's places the filter bar's place or Remote found, for the
-- card (NULL when neither is set or none fits)
CREATE OR REPLACE FUNCTION job_place_found(locations TEXT[]) RETURNS TEXT
LANGUAGE sql STABLE AS $$
  SELECT l FROM settings s, unnest(locations) WITH ORDINALITY AS u(l, n)
  WHERE s.name = 'job_filters'
    AND (EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(s.value->'placeMatch', '[]')) p
                 WHERE trim(p) <> '' AND lower(trim(l)) ~ job_place(p))
         OR (COALESCE((s.value->>'remote')::boolean, false) AND l ~* '\yremote\y'))
  ORDER BY n LIMIT 1
$$;
