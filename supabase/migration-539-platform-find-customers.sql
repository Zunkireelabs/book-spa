-- Migration 539: platform admin "Find customers" (ZNLY-468), the zennly-leads tool inside the platform admin.
-- Businesses found by searches, our contact history with them, the places we search and every search run.
-- Searches run on the search computer (scripts/find-customers/worker.py), which signs in as a platform admin and picks
-- requests up here. RLS on with no policies: everything goes through platform-admin RPCs.
-- Number 539 is not yet claimed in Plane: claim it and check open PRs before merging. Idempotent. Needs 529, 537, 538.
-- Applied: local only / stage <pending> / prod <pending>.
-- Reversible: DROP the platform_prospect* functions, then tables platform_prospect_touches, _runs, _areas, _worker, platform_prospects.

BEGIN;

CREATE TABLE IF NOT EXISTS public.platform_prospects (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_id   bigint UNIQUE,                 -- the row's id in the search computer's own database
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  brand       text CHECK (length(brand) <= 160),
  type        text NOT NULL DEFAULT 'other',
  country     text NOT NULL DEFAULT 'NP' CHECK (length(country) = 2),
  area        text,
  city        text,
  place       text GENERATED ALWAYS AS (COALESCE(area, city)) STORED,
  address     text,
  phone       text,
  email       text,
  website     text,
  instagram   text,
  facebook    text,
  software    text,
  rating      numeric(2,1),
  reviews     int,
  lat         double precision,
  lng         double precision,
  google_id   text,
  source_url  text,
  other_places jsonb NOT NULL DEFAULT '[]'::jsonb,
  status      text NOT NULL DEFAULT 'To contact' CHECK (status IN ('To contact', 'Contacted', 'Replied', 'Demo', 'Customer', 'Said no')),
  lead_id     uuid REFERENCES public.platform_leads(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_prospects_list_idx ON public.platform_prospects (country, status, reviews DESC NULLS LAST, id);
CREATE INDEX IF NOT EXISTS platform_prospects_phone_idx ON public.platform_prospects (phone);
CREATE INDEX IF NOT EXISTS platform_prospects_google_idx ON public.platform_prospects (google_id);
CREATE INDEX IF NOT EXISTS platform_prospects_lead_idx ON public.platform_prospects (lead_id);

CREATE TABLE IF NOT EXISTS public.platform_prospect_touches (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_id   bigint UNIQUE,
  prospect_id bigint NOT NULL REFERENCES public.platform_prospects(id) ON DELETE CASCADE,
  at          timestamptz NOT NULL DEFAULT now(),
  channel     text NOT NULL,
  status      text,
  note        text CHECK (length(note) <= 2000),
  by_user     uuid
);
CREATE INDEX IF NOT EXISTS platform_prospect_touches_idx ON public.platform_prospect_touches (prospect_id, at DESC);
CREATE INDEX IF NOT EXISTS platform_prospect_touches_at_idx ON public.platform_prospect_touches (at);

CREATE TABLE IF NOT EXISTS public.platform_prospect_areas (
  name     text PRIMARY KEY,
  lat      double precision NOT NULL,
  lng      double precision NOT NULL,
  radius_m int NOT NULL,
  spots    int NOT NULL DEFAULT 1,           -- how many points a search looks from
  searched boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.platform_prospect_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_key  text UNIQUE,
  kind        text NOT NULL CHECK (kind IN ('Google Maps', 'Instagram and Facebook', 'Research', 'Lookup', 'Software')),
  place       text,
  params      jsonb NOT NULL DEFAULT '{}'::jsonb,
  state       text NOT NULL DEFAULT 'Waiting' CHECK (state IN ('Waiting', 'Searching', 'Finished', 'Stopped', 'Blocked by Google', 'Failed')),
  stop        boolean NOT NULL DEFAULT false,
  step        int NOT NULL DEFAULT 0,
  total       int NOT NULL DEFAULT 0,
  seen        int NOT NULL DEFAULT 0,
  added       int NOT NULL DEFAULT 0,
  message     text,
  result      jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS platform_prospect_runs_at_idx ON public.platform_prospect_runs (created_at DESC);
-- One search at a time: the search computer has one browser.
CREATE UNIQUE INDEX IF NOT EXISTS platform_prospect_runs_one_idx ON public.platform_prospect_runs ((true)) WHERE state IN ('Waiting', 'Searching');

CREATE TABLE IF NOT EXISTS public.platform_prospect_worker (only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row), seen_at timestamptz NOT NULL);

ALTER TABLE public.platform_prospects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_prospect_touches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_prospect_areas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_prospect_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_prospect_worker ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_prospects, public.platform_prospect_touches, public.platform_prospect_areas, public.platform_prospect_runs,
  public.platform_prospect_worker FROM PUBLIC, anon, authenticated;

-- ---------- reads ----------
-- Overview, Find places and Runs in one call. Nepal only, like the original dashboard.
CREATE OR REPLACE FUNCTION public.platform_prospects_home()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET plan_cache_mode TO force_custom_plan AS $$
DECLARE v_today date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
BEGIN
  PERFORM platform_assert_admin();
  RETURN jsonb_build_object(
    'counts', (SELECT COALESCE(jsonb_object_agg(status, n), '{}'::jsonb) FROM (SELECT status, count(*) n FROM platform_prospects WHERE country = 'NP' GROUP BY status) s),
    'have', (SELECT jsonb_build_object('todoPhone', count(*) FILTER (WHERE status = 'To contact' AND phone IS NOT NULL), 'phone', count(phone), 'website', count(website),
                                       'email', count(email), 'map', count(lat), 'brands', count(DISTINCT lower(COALESCE(brand, name))) FILTER (WHERE status = 'Customer'))
             FROM platform_prospects WHERE country = 'NP'),
    'areas', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', a.name, 'name', a.name, 'lat', a.lat, 'lng', a.lng, 'radius', a.radius_m, 'spots', a.spots, 'found', COALESCE(s.found, 0),
                'reached', COALESCE(s.reached, 0), 'customers', COALESCE(s.customers, 0),
                'state', CASE WHEN COALESCE(s.found, 0) = 0 THEN CASE WHEN a.searched THEN 'empty' ELSE 'unsearched' END
                              WHEN s.customers > 0 THEN 'reached' WHEN s.reached > 0 THEN 'partial' ELSE 'untouched' END) ORDER BY a.name), '[]'::jsonb)
              FROM platform_prospect_areas a
              LEFT JOIN (SELECT area, count(*) found, count(*) FILTER (WHERE status <> 'To contact') reached, count(*) FILTER (WHERE status = 'Customer') customers
                         FROM platform_prospects WHERE country = 'NP' AND area IS NOT NULL GROUP BY area) s ON s.area = a.name),
    'call', (SELECT COALESCE(jsonb_agg(to_jsonb(c)), '[]'::jsonb) FROM (SELECT id, name, type, place, phone, country, status, reviews FROM platform_prospects
             WHERE country = 'NP' AND status = 'To contact' AND phone IS NOT NULL ORDER BY reviews DESC NULLS LAST, id LIMIT 6) c),
    'days', (SELECT jsonb_agg(jsonb_build_object('day', d::date, 'c', (SELECT count(*) FROM platform_prospect_touches t
                WHERE t.at >= (d::date)::timestamp AT TIME ZONE 'Asia/Kathmandu' AND t.at < (d::date + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu')) ORDER BY d)
             FROM generate_series(v_today - 13, v_today, interval '1 day') d),
    'runs', (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC), '[]'::jsonb) FROM (SELECT id, kind, place, state, step, seen, added, message, created_at
             FROM platform_prospect_runs WHERE kind <> 'Lookup' ORDER BY created_at DESC LIMIT 100) r));
END $$;

-- The search that is running (or the last one asked for) and whether the search computer is on. Polled while one runs.
CREATE OR REPLACE FUNCTION public.platform_prospect_run_status(p_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET plan_cache_mode TO force_custom_plan AS $$
BEGIN
  PERFORM platform_assert_admin();
  RETURN jsonb_build_object(
    'online', COALESCE((SELECT seen_at > now() - interval '30 seconds' FROM platform_prospect_worker), false),
    'run', (SELECT to_jsonb(r) - 'source_key' FROM platform_prospect_runs r
            WHERE CASE WHEN p_id IS NULL THEN r.state IN ('Waiting', 'Searching') ELSE r.id = p_id END LIMIT 1));
END $$;

-- p: {country, statuses[], place, type, q, phone, software ('' = none found), sort, desc, limit, offset, perStatus}
-- perStatus returns the first n of every status, for the board. counts ignore the filters: they are the step cards.
CREATE OR REPLACE FUNCTION public.platform_prospects_list(p jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET plan_cache_mode TO force_custom_plan AS $$
DECLARE
  v_country text := COALESCE(p->>'country', 'NP');
  v_q       text := lower(btrim(COALESCE(p->>'q', '')));
  v_digits  text := regexp_replace(COALESCE(p->>'q', ''), '\D', '', 'g');
  v_status  text[] := CASE WHEN jsonb_typeof(p->'statuses') = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(p->'statuses')) END;
  v_each    int := CASE WHEN p->>'perStatus' IS NOT NULL THEN LEAST((p->>'perStatus')::int, 200) END; -- LEAST alone skips a NULL
  v_limit   int := LEAST(GREATEST(COALESCE((p->>'limit')::int, 10), 1), 500);
  v_offset  int := GREATEST(COALESCE((p->>'offset')::int, 0), 0);
  v_sort    text := COALESCE(p->>'sort', 'reviews');
  v_desc    boolean := COALESCE((p->>'desc')::boolean, v_sort IN ('reviews', 'rating'));
BEGIN
  PERFORM platform_assert_admin();
  RETURN (
    WITH hit AS MATERIALIZED (
      SELECT * FROM platform_prospects
      WHERE country = v_country
        AND (v_status IS NULL OR status = ANY (v_status))
        AND (p->>'place' IS NULL OR place = p->>'place')
        AND (p->>'type' IS NULL OR type = p->>'type')
        AND (NOT COALESCE((p->>'phone')::boolean, false) OR phone IS NOT NULL)
        AND (p->>'software' IS NULL OR COALESCE(software, '') = p->>'software')
        AND (v_q = '' OR position(v_q IN lower(name || ' ' || COALESCE(brand, ''))) > 0 OR (length(v_digits) >= 3 AND position(v_digits IN phone) > 0))
    ), ranked AS (
      SELECT *, row_number() OVER (PARTITION BY CASE WHEN v_each IS NOT NULL THEN status END ORDER BY
          CASE WHEN v_sort = 'name' AND NOT v_desc THEN lower(name) WHEN v_sort = 'place' AND NOT v_desc THEN lower(place) END,
          CASE WHEN v_sort = 'name' AND v_desc THEN lower(name) WHEN v_sort = 'place' AND v_desc THEN lower(place) END DESC NULLS LAST,
          CASE WHEN v_sort = 'rating' AND NOT v_desc THEN rating WHEN v_sort = 'reviews' AND NOT v_desc THEN reviews END,
          CASE WHEN v_sort = 'rating' AND v_desc THEN rating WHEN v_sort = 'reviews' AND v_desc THEN reviews END DESC NULLS LAST, id) AS n
      FROM hit
    )
    SELECT jsonb_build_object(
      'total', (SELECT count(*) FROM hit),
      'shown', (SELECT COALESCE(jsonb_object_agg(status, c), '{}'::jsonb) FROM (SELECT status, count(*) c FROM hit GROUP BY status) x),
      'counts', (SELECT COALESCE(jsonb_object_agg(status, c), '{}'::jsonb) FROM (SELECT status, count(*) c FROM platform_prospects WHERE country = v_country GROUP BY status) x),
      'places', (SELECT COALESCE(jsonb_agg(DISTINCT place), '[]'::jsonb) FROM platform_prospects WHERE country = v_country AND place IS NOT NULL),
      'types', (SELECT COALESCE(jsonb_agg(DISTINCT type), '[]'::jsonb) FROM platform_prospects WHERE country = v_country),
      'rows', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'brand', r.brand, 'type', r.type, 'country', r.country, 'area', r.area, 'city', r.city, 'place', r.place,
                 'phone', r.phone, 'email', r.email, 'website', r.website, 'software', r.software, 'rating', r.rating, 'reviews', r.reviews, 'status', r.status, 'lat', r.lat, 'lng', r.lng,
                 'google_id', r.google_id, 'last', (SELECT max(t.at) FROM platform_prospect_touches t WHERE t.prospect_id = r.id)) ORDER BY r.n, r.id), '[]'::jsonb)
               FROM ranked r WHERE CASE WHEN v_each IS NOT NULL THEN r.n <= v_each ELSE r.n > v_offset AND r.n <= v_offset + v_limit END)));
END $$;

CREATE OR REPLACE FUNCTION public.platform_prospects_software(p_country text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET plan_cache_mode TO force_custom_plan AS $$
BEGIN
  PERFORM platform_assert_admin();
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object('name', software, 'n', n) ORDER BY n DESC, software), '[]'::jsonb)
          FROM (SELECT COALESCE(software, '') software, count(*) FILTER (WHERE country = p_country) n FROM platform_prospects GROUP BY 1) s);
END $$;

CREATE OR REPLACE FUNCTION public.platform_prospects_map()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET plan_cache_mode TO force_custom_plan AS $$
BEGIN
  PERFORM platform_assert_admin();
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'brand', brand, 'place', place, 'phone', phone, 'status', status, 'lat', lat, 'lng', lng)), '[]'::jsonb)
          FROM platform_prospects WHERE country = 'NP' AND (lat IS NOT NULL OR status = 'Customer'));
END $$;

CREATE OR REPLACE FUNCTION public.platform_prospect_get(p_id bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET plan_cache_mode TO force_custom_plan AS $$
BEGIN
  PERFORM platform_assert_admin();
  RETURN (SELECT to_jsonb(b) || jsonb_build_object(
      'touches', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.id, 'at', t.at, 'channel', t.channel, 'status', t.status, 'note', t.note) ORDER BY t.at DESC, t.id DESC), '[]'::jsonb)
                  FROM platform_prospect_touches t WHERE t.prospect_id = b.id),
      'others', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', o.id, 'place', o.place, 'name', o.name, 'status', o.status) ORDER BY o.place), '[]'::jsonb)
                 FROM platform_prospects o WHERE b.brand IS NOT NULL AND lower(o.brand) = lower(b.brand) AND o.country = b.country AND o.id <> b.id))
    FROM platform_prospects b WHERE b.id = p_id);
END $$;

-- ---------- writes ----------
-- A new status, a note, or both. A note on somebody nobody had contacted also moves them to Contacted.
CREATE OR REPLACE FUNCTION public.platform_prospect_update(p_id bigint, p_status text DEFAULT NULL, p_channel text DEFAULT NULL, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET plan_cache_mode TO force_custom_plan AS $$
DECLARE v_old text; v_new text; v_note text := NULLIF(left(btrim(COALESCE(p_note, '')), 2000), '');
BEGIN
  PERFORM platform_assert_admin();
  SELECT status INTO v_old FROM platform_prospects WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  v_new := COALESCE(p_status, CASE WHEN v_note IS NOT NULL AND v_old = 'To contact' THEN 'Contacted' END, v_old);
  IF v_new = v_old AND v_note IS NULL THEN RETURN; END IF;
  UPDATE platform_prospects SET status = v_new, updated_at = now() WHERE id = p_id;
  INSERT INTO platform_prospect_touches (prospect_id, channel, status, note, by_user) VALUES (p_id, left(COALESCE(p_channel, 'Status'), 40), v_new, v_note, auth.uid());
END $$;

CREATE OR REPLACE FUNCTION public.platform_prospect_to_lead(p_id bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET plan_cache_mode TO force_custom_plan AS $$
DECLARE b platform_prospects; v_id uuid;
BEGIN
  PERFORM platform_assert_admin();
  SELECT * INTO b FROM platform_prospects WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF b.lead_id IS NOT NULL THEN RETURN b.lead_id; END IF;
  IF b.phone IS NULL AND b.email IS NULL THEN RAISE EXCEPTION 'A lead needs a phone number or an email'; END IF;
  INSERT INTO platform_leads (form, business_name, full_name, phone, email, answers, notes)
  VALUES ('manual', left(b.name, 160), 'Owner not known', left(b.phone, 40), lower(left(b.email, 254)), jsonb_build_object('channel', 'Find customers'),
          ARRAY(SELECT t.channel || ': ' || t.note FROM platform_prospect_touches t WHERE t.prospect_id = p_id AND t.note IS NOT NULL ORDER BY t.at DESC LIMIT 20))
  RETURNING id INTO v_id;
  UPDATE platform_prospects SET lead_id = v_id, updated_at = now() WHERE id = p_id;
  RETURN v_id;
END $$;

-- p_branches: [{area, city, phone, name, address, lat, lng, google_id, url, website, rating, reviews, type}]. Every branch is a
-- customer of its own; one we already have turns into a customer instead of being added twice.
CREATE OR REPLACE FUNCTION public.platform_prospects_add_customers(p_brand text, p_branches jsonb)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET plan_cache_mode TO force_custom_plan AS $$
DECLARE
  v_brand text := left(regexp_replace(btrim(COALESCE(p_brand, '')), '\s+', ' ', 'g'), 160);
  x jsonb; v_id bigint; v_used bigint[] := '{}'; v_phone text; v_area text; a platform_prospect_areas; v_lat float8; v_lng float8;
BEGIN
  PERFORM platform_assert_admin();
  IF v_brand = '' THEN RAISE EXCEPTION 'Give the business a name'; END IF;
  IF jsonb_typeof(p_branches) IS DISTINCT FROM 'array' OR jsonb_array_length(p_branches) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Choose between 1 and 200 branches'; END IF;
  FOR x IN SELECT value FROM jsonb_array_elements(p_branches) LOOP
    v_phone := regexp_replace(COALESCE(x->>'phone', ''), '[^0-9+]', '', 'g');
    v_phone := NULLIF(left(CASE WHEN v_phone ~ '^9[678]\d{8}$' THEN '+977' || v_phone WHEN v_phone ~ '^0\d{8}$' THEN '+977' || substr(v_phone, 2) ELSE v_phone END, 40), '');
    v_lat := (x->>'lat')::float8; v_lng := (x->>'lng')::float8; v_area := NULLIF(btrim(x->>'area'), '');
    -- The nearest place whose circle holds the point (metres, flat-earth maths is plenty at this size).
    IF v_lat IS NOT NULL AND v_lng IS NOT NULL THEN
      SELECT q.name INTO v_area FROM (SELECT name, radius_m, 111320 * sqrt(power(lat - v_lat, 2) + power((lng - v_lng) * cos(radians(v_lat)), 2)) d FROM platform_prospect_areas) q
      WHERE q.d <= q.radius_m ORDER BY q.d LIMIT 1;
      v_area := COALESCE(v_area, NULLIF(btrim(x->>'area'), ''));
    END IF;
    SELECT * INTO a FROM platform_prospect_areas WHERE lower(name) = lower(v_area);
    v_area := COALESCE(a.name, v_area);
    SELECT id INTO v_id FROM platform_prospects b
    WHERE b.country = 'NP' AND b.id <> ALL (v_used)
      AND (b.google_id = x->>'google_id'
        OR (b.phone = v_phone AND (b.area IS NULL OR v_area IS NULL OR b.area = v_area))
        OR (lower(COALESCE(b.brand, b.name)) = lower(v_brand) AND b.area = v_area AND (x->>'google_id' IS NULL OR b.google_id IS NULL)))
    ORDER BY (b.google_id = x->>'google_id') DESC NULLS LAST, b.id LIMIT 1;
    IF v_id IS NULL THEN
      INSERT INTO platform_prospects (name, brand, type, area, city, address, phone, website, rating, reviews, lat, lng, google_id, source_url, status)
      VALUES (left(COALESCE(NULLIF(btrim(x->>'name'), ''), v_brand || COALESCE(', ' || v_area, '')), 200), v_brand,
              COALESCE(NULLIF(x->>'type', ''), (SELECT type FROM platform_prospects WHERE lower(brand) = lower(v_brand) LIMIT 1), 'other'), v_area, left(x->>'city', 80), left(x->>'address', 300), v_phone,
              CASE WHEN x->>'website' ~* '^https?://' THEN left(x->>'website', 300) END, (x->>'rating')::numeric, (x->>'reviews')::int,
              COALESCE(v_lat, a.lat), COALESCE(v_lng, a.lng), x->>'google_id', CASE WHEN x->>'url' ~ '^https://www\.google\.com/maps/' THEN x->>'url' END, 'Customer')
      RETURNING id INTO v_id;
    ELSE
      UPDATE platform_prospects SET brand = v_brand, status = 'Customer', phone = COALESCE(phone, v_phone), area = COALESCE(area, v_area), lat = COALESCE(lat, v_lat, a.lat),
        lng = COALESCE(lng, v_lng, a.lng), google_id = COALESCE(google_id, x->>'google_id'), updated_at = now() WHERE id = v_id;
    END IF;
    v_used := v_used || v_id;
    INSERT INTO platform_prospect_touches (prospect_id, channel, status, note, by_user) VALUES (v_id, 'Added', 'Customer', 'Added as a Zennly customer.', auth.uid());
  END LOOP;
  RETURN cardinality(v_used);
END $$;

-- Businesses a person approved from a software search: ids from the search computer, or names it did not know yet.
CREATE OR REPLACE FUNCTION public.platform_prospects_set_software(p_software text, p_country text, p_source_ids bigint[], p_new text[])
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET plan_cache_mode TO force_custom_plan AS $$
DECLARE v_name text; v_n int; v_m int;
BEGIN
  PERFORM platform_assert_admin();
  v_name := left(btrim(p_software), 40);
  IF COALESCE(v_name, '') = '' THEN RAISE EXCEPTION 'Give the software a name'; END IF;
  v_name := COALESCE((SELECT software FROM platform_prospects WHERE lower(software) = lower(v_name) LIMIT 1), v_name);
  UPDATE platform_prospects SET software = v_name, updated_at = now() WHERE source_id = ANY (p_source_ids) AND software IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  INSERT INTO platform_prospects (name, country, software)
  SELECT DISTINCT left(btrim(x), 200), p_country, v_name FROM unnest(p_new) x
  WHERE btrim(x) <> '' AND NOT EXISTS (SELECT 1 FROM platform_prospects b WHERE b.country = p_country AND lower(b.name) = lower(btrim(x)) AND b.software = v_name);
  GET DIAGNOSTICS v_m = ROW_COUNT;
  RETURN v_n + v_m;
END $$;

-- ---------- searches ----------
CREATE OR REPLACE FUNCTION public.platform_prospect_search(p_kind text, p_place text, p_params jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET plan_cache_mode TO force_custom_plan AS $$
DECLARE v_id uuid; v_words int := CASE WHEN jsonb_typeof(p_params->'words') = 'array' THEN jsonb_array_length(p_params->'words') ELSE 0 END;
BEGIN
  PERFORM platform_assert_admin();
  IF p_kind IN ('Google Maps', 'Instagram and Facebook') THEN
    IF NOT EXISTS (SELECT 1 FROM platform_prospect_areas WHERE name = p_place) THEN RAISE EXCEPTION 'Unknown place'; END IF;
    IF v_words NOT BETWEEN 1 AND 15 THEN RAISE EXCEPTION 'Choose between 1 and 15 things to look for'; END IF;
  END IF;
  IF length(p_params::text) > 4000 THEN RAISE EXCEPTION 'Too much text'; END IF;
  -- A search whose computer went away must not block the next one.
  UPDATE platform_prospect_runs SET state = 'Stopped', message = 'The search computer was turned off.', finished_at = now()
  WHERE state = 'Searching' AND NOT EXISTS (SELECT 1 FROM platform_prospect_worker WHERE seen_at > now() - interval '2 minutes');
  BEGIN
    INSERT INTO platform_prospect_runs (kind, place, params) VALUES (p_kind, left(p_place, 80), p_params) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Another search is still running. Stop it or wait for it to finish.';
  END;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.platform_prospect_search_stop(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET plan_cache_mode TO force_custom_plan AS $$
BEGIN
  PERFORM platform_assert_admin();
  UPDATE platform_prospect_runs SET stop = true,
    state = CASE WHEN state = 'Waiting' OR NOT EXISTS (SELECT 1 FROM platform_prospect_worker WHERE seen_at > now() - interval '2 minutes') THEN 'Stopped' ELSE state END,
    finished_at = CASE WHEN state = 'Waiting' THEN now() END
  WHERE id = p_id AND state IN ('Waiting', 'Searching');
END $$;

-- The search computer calls this every few seconds: it says "I am on" and takes the waiting search, if any.
CREATE OR REPLACE FUNCTION public.platform_prospect_worker_next()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET plan_cache_mode TO force_custom_plan AS $$
DECLARE v jsonb;
BEGIN
  PERFORM platform_assert_admin();
  INSERT INTO platform_prospect_worker (seen_at) VALUES (now()) ON CONFLICT (only_row) DO UPDATE SET seen_at = now();
  UPDATE platform_prospect_runs r SET state = 'Searching' WHERE state = 'Waiting' RETURNING jsonb_build_object('id', id, 'kind', kind, 'place', place, 'params', params) INTO v;
  RETURN v;
END $$;

-- p: {state, step, total, seen, added, message, result}. Returns true when a person pressed Stop.
CREATE OR REPLACE FUNCTION public.platform_prospect_worker_report(p_id uuid, p jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET plan_cache_mode TO force_custom_plan AS $$
DECLARE r platform_prospect_runs;
BEGIN
  PERFORM platform_assert_admin();
  UPDATE platform_prospect_worker SET seen_at = now() WHERE only_row; -- the API refuses an UPDATE without WHERE
  UPDATE platform_prospect_runs SET state = COALESCE(p->>'state', state), step = COALESCE((p->>'step')::int, step), total = COALESCE((p->>'total')::int, total),
    seen = COALESCE((p->>'seen')::int, seen), added = COALESCE((p->>'added')::int, added), message = COALESCE(left(p->>'message', 500), message), result = COALESCE(p->'result', result),
    finished_at = CASE WHEN COALESCE(p->>'state', 'Searching') <> 'Searching' THEN now() END
  WHERE id = p_id AND state = 'Searching' RETURNING * INTO r;
  IF NOT FOUND THEN RETURN true; END IF;
  IF r.kind = 'Google Maps' AND r.step > 0 THEN UPDATE platform_prospect_areas SET searched = true WHERE name = r.place AND NOT searched; END IF;
  RETURN r.stop;
END $$;

-- The search computer's rows. Fills blanks only: a status, brand or note set here is never overwritten. Returns how many are new.
CREATE OR REPLACE FUNCTION public.platform_prospects_import(p_rows jsonb, p_touches jsonb DEFAULT '[]', p_areas jsonb DEFAULT '[]', p_runs jsonb DEFAULT '[]')
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public SET plan_cache_mode TO force_custom_plan AS $$
DECLARE v_new int;
BEGIN
  PERFORM platform_assert_admin();
  CREATE TEMP TABLE IF NOT EXISTS _in (LIKE platform_prospects) ON COMMIT DROP;
  TRUNCATE _in;
  INSERT INTO _in (id, source_id, name, brand, type, country, area, city, address, phone, email, website, instagram, facebook, software, rating, reviews, lat, lng, google_id, source_url, other_places, status, created_at, updated_at)
  SELECT 0, x.source_id, left(x.name, 200), x.brand, COALESCE(x.type, 'other'), COALESCE(x.country, 'NP'), x.area, x.city, x.address, x.phone, x.email, x.website, x.instagram, x.facebook, x.software, x.rating, x.reviews,
         x.lat, x.lng, x.google_id, x.source_url, COALESCE(x.other_places, '[]'), COALESCE(x.status, 'To contact'), COALESCE(x.created_at, now()), now()
  FROM jsonb_populate_recordset(NULL::platform_prospects, p_rows) x WHERE x.source_id IS NOT NULL AND x.name IS NOT NULL;
  -- A business added here by hand that a search now finds: join them instead of adding it twice.
  UPDATE platform_prospects b SET source_id = m.source_id
  FROM (SELECT DISTINCT ON (o.id) o.id, i.source_id FROM _in i JOIN platform_prospects o ON o.source_id IS NULL AND o.country = i.country
          AND (o.google_id = i.google_id OR (o.phone = i.phone AND lower(o.name) = lower(i.name)))
        WHERE NOT EXISTS (SELECT 1 FROM platform_prospects e WHERE e.source_id = i.source_id) ORDER BY o.id, i.source_id) m
  WHERE b.id = m.id AND m.id = (SELECT min(o2.id) FROM _in i2 JOIN platform_prospects o2 ON o2.source_id IS NULL AND o2.country = i2.country
          AND (o2.google_id = i2.google_id OR (o2.phone = i2.phone AND lower(o2.name) = lower(i2.name))) WHERE i2.source_id = m.source_id);
  SELECT count(*) INTO v_new FROM _in i WHERE NOT EXISTS (SELECT 1 FROM platform_prospects e WHERE e.source_id = i.source_id);
  INSERT INTO platform_prospects AS b (source_id, name, brand, type, country, area, city, address, phone, email, website, instagram, facebook, software, rating, reviews, lat, lng, google_id, source_url, other_places, status, created_at)
  SELECT source_id, name, brand, type, country, area, city, address, phone, email, website, instagram, facebook, software, rating, reviews, lat, lng, google_id, source_url, other_places, status, created_at FROM _in
  ON CONFLICT (source_id) DO UPDATE SET
    brand = COALESCE(b.brand, EXCLUDED.brand), area = COALESCE(b.area, EXCLUDED.area), city = COALESCE(b.city, EXCLUDED.city), address = COALESCE(b.address, EXCLUDED.address),
    phone = COALESCE(b.phone, EXCLUDED.phone), email = COALESCE(b.email, EXCLUDED.email), website = COALESCE(b.website, EXCLUDED.website), instagram = COALESCE(b.instagram, EXCLUDED.instagram),
    facebook = COALESCE(b.facebook, EXCLUDED.facebook), software = COALESCE(b.software, EXCLUDED.software), rating = COALESCE(EXCLUDED.rating, b.rating), reviews = COALESCE(EXCLUDED.reviews, b.reviews),
    lat = COALESCE(b.lat, EXCLUDED.lat), lng = COALESCE(b.lng, EXCLUDED.lng), google_id = COALESCE(b.google_id, EXCLUDED.google_id), source_url = COALESCE(b.source_url, EXCLUDED.source_url),
    other_places = EXCLUDED.other_places, updated_at = now();
  INSERT INTO platform_prospect_touches (source_id, prospect_id, at, channel, status, note)
  SELECT (t->>'source_id')::bigint, b.id, (t->>'at')::timestamptz, COALESCE(t->>'channel', 'Status'), t->>'status', t->>'note'
  FROM jsonb_array_elements(p_touches) t JOIN platform_prospects b ON b.source_id = (t->>'prospect')::bigint ON CONFLICT (source_id) DO NOTHING;
  INSERT INTO platform_prospect_areas AS a (name, lat, lng, radius_m, spots, searched)
  SELECT x.name, x.lat, x.lng, x.radius_m, x.spots, x.searched FROM jsonb_populate_recordset(NULL::platform_prospect_areas, p_areas) x
  ON CONFLICT (name) DO UPDATE SET lat = EXCLUDED.lat, lng = EXCLUDED.lng, radius_m = EXCLUDED.radius_m, spots = EXCLUDED.spots, searched = a.searched OR EXCLUDED.searched;
  INSERT INTO platform_prospect_runs (source_key, kind, place, state, step, total, seen, added, created_at, finished_at)
  SELECT x.source_key, x.kind, x.place, 'Finished', x.step, x.step, x.seen, x.added, x.created_at, x.created_at FROM jsonb_populate_recordset(NULL::platform_prospect_runs, p_runs) x
  ON CONFLICT (source_key) DO NOTHING;
  RETURN v_new;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'platform\_prospect%' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $$;

INSERT INTO public.schema_migrations (version, name)
VALUES ('539', 'platform-find-customers') ON CONFLICT (version) DO NOTHING;
NOTIFY pgrst, 'reload schema';

COMMIT;
