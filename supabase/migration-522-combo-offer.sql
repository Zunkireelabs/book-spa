-- Migration 522: an offer on a combo, as a PERCENT off or a FLAT price (the same two choices a service has). The combo's price is the sum of its steps
--   (migrations 484/487/489). The offer is the combo's own services.offer_enabled / offer_type / offer_value:
--     percent: offer_type = 'percent', 0 < value < 100: the price is the sum less that percent.
--     flat:    offer_type = 'fixed',   0 < value < the LOWEST possible sum of the steps (min_total): value IS the combo's whole price, never above the sum (LEAST).
--   Anything else (off, out of range, a flat price at or above min_total) is not an offer: the lines are written exactly as in 487.
--   PRICE OVERRIDE (services.combo_price_override, the one new services column; NULL = none; CHECK > 0 and only on a combo): an admin sets the combo's own price O. It REPLACES
--     the sum of the steps as the base: price = O exactly, higher or lower than the sum, whoever does the steps, shown plainly (not struck through). An offer is taken off O:
--     a percent p -> ROUND(O*(1-p/100),2); a flat price G -> G, and it is an offer only while 0 < G < O. combo_price_summary reports min_total = max_total = O (pre-offer) and
--     price_override = O; with no offer on top public_get_bookable_services has is_on_offer false and original_price_npr NULL. A booking records its exact total T on
--     every line in booking_combo_items.fixed_total (T = O, or the offer taken off O); a reassign / reschedule re-splits T over the lines (the last line absorbs rounding),
--     so the booking keeps the exact price it was written with. Clearing the override later never re-prices a booking.
--   Charge: every writer / re-pricer goes through ONE function, combo_line_shares(raws, percent, flat, exact), so SUM(base_share_amount) = bookings.base_amount holds
--   (issue_invoice needs it). Percent: total_after = ROUND(total*(1-p/100),2), each line ROUND(raw*(1-p/100),2). Flat F: total_after = LEAST(F, total), each line
--   ROUND(raw*total_after/total, 2). Both: the LAST line (highest display_order) is total_after minus the lines before it, so the lines add up to total_after to the
--   paisa. The same rule is applyOffer() in src/utils/serviceCatalog.js.
--   Each line records the offer it was written with in the nullable columns booking_combo_items.offer_percent / offer_flat (both NULL = no offer; every pre-522 line).
--   A flat price is stored as the flat price, NOT converted to a percent: a tiered combo's raw sum changes with the staff, so one percent could not stay exact.
--   Reassigning staff (trg_combo_item_tier_reprice, 382): percent = the changed line is re-priced as combo_offer_amount(new_raw, OLD.offer_percent); flat = all lines are
--   re-split over the new raw prices (_combo_reprice_lines), total LEAST(F, new sum). Either way it is the booking's OWN offer, never today's, so editing the combo's
--   offer later never re-prices a booking, and a NULL line (no offer / legacy) gets new_raw exactly, identical to 382.
--   Display: combo_price_summary gains offer_percent and offer_flat (min_total / max_total stay PRE-offer). public_get_bookable_services keeps its signature (the
--   marketplace RPC, 475, does to_jsonb() over it: a new column would add a key to a contract we don't own); for a combo with an offer its price_npr /
--   effective_price_npr / min_price / max_price are AFTER the offer (a flat price: all = F, price_type 'fixed'), is_on_offer = true, original_price_npr = the pre-offer
--   lowest sum. The exact offer comes from the anon RPC public_get_combo_offers (combo_id, offer_percent, offer_flat). service_combo_prices() (staff) returns both too.
-- (Numbered 517 on its branch; renumbered 522 once 518-520 were live, ZNLY-787. reschedule_booking is rebuilt on the 519 body, so moved_to_id and the marketplace owner carry stay.)
-- reschedule_booking (519 body) copies each combo line's offer_percent / offer_flat, and re-splits a flat price once all lines are in, so a reassign after a reschedule keeps the offer.
-- (combo_price_override is a new column: it is NULL on every existing combo, so it changes nothing until an admin sets one.)
-- BEFORE PROMOTING TO PROD: combos that already store an offer start discounting the moment 522 ships (the offer was stored but ignored until now). Check and decide per combo:
--     select id, name, offer_type, offer_value from services where is_combo and offer_enabled and offer_type in ('percent', 'fixed');
--   A stored 'fixed' value that is >= the combo's lowest sum of steps stays ignored (not an offer): compare with select combo_id, min_total from combo_price_summary(array(select id from services where is_combo)).
-- Idempotent: ADD COLUMN IF NOT EXISTS, DROP IF EXISTS + CREATE [OR REPLACE]. Rollback: supabase/rollback/522-combo-offer.sql (the manual steps below are what it does): ALTER TABLE booking_combo_items DROP COLUMN offer_percent, DROP COLUMN offer_flat, DROP COLUMN fixed_total, and ALTER TABLE services DROP COLUMN combo_price_override (after restoring
--   the older bodies listed here); restore the 489 bodies of combo_price_summary / service_combo_prices, the 514 body of public_get_bookable_services, the 497 body of _combo_write_lines,
--   the 382 body of trg_combo_item_tier_reprice, the 519 body of reschedule_booking (migration-519-marketplace-cancel-booking.sql); DROP FUNCTION public.public_get_combo_offers(text),
--   public.combo_offer_amount(numeric, numeric), public.combo_offer_price(numeric, numeric, numeric), public.combo_line_shares(numeric[], numeric, numeric, numeric), public._combo_offer(uuid), public._combo_reprice_lines(uuid), public._combo_reprice_flat(uuid).

BEGIN;
SET LOCAL lock_timeout = '5s';

-- The % each combo line was written with (NULL = no offer). Not exposed for editing: only _combo_write_lines sets it. No RLS/grant change needed:
-- table policies are row-level, and no column-level grants exist on this table. public_create_combo_booking_items RETURNS SETOF booking_combo_items, so
-- its rows now carry this column too (a customer reading back their own lines).
ALTER TABLE public.booking_combo_items ADD COLUMN IF NOT EXISTS offer_percent numeric;
-- The flat price (the combo's whole price) each combo line was written with (NULL = none). A line has offer_percent OR offer_flat, never both. A flat price is NOT
-- turned into one percent: a tiered combo's raw sum changes with the staff, so a reassign must re-split the SAME flat price over the new raw prices.
ALTER TABLE public.booking_combo_items ADD COLUMN IF NOT EXISTS offer_flat numeric;
-- The exact total a booking of an OVERRIDDEN combo was written at (the override, or the offer taken off it). Same idea as offer_flat but without LEAST: the booking's
-- price is this number whatever the steps cost. A line has offer_percent, offer_flat OR fixed_total, never two.
ALTER TABLE public.booking_combo_items ADD COLUMN IF NOT EXISTS fixed_total numeric;
-- The combo's own price, set by an admin: it replaces the sum of the steps as the base. Only a combo may have one, and it must be > 0 (NULL = the sum of the steps).
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS combo_price_override numeric
  CONSTRAINT services_combo_price_override_chk CHECK (combo_price_override IS NULL OR (combo_price_override > 0 AND is_combo));

-- The one rounding rule (pure arithmetic, no data access: left executable by everyone so the staff-role trigger path can call it).
CREATE OR REPLACE FUNCTION public.combo_offer_amount(p_amount numeric, p_percent numeric)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$ SELECT CASE WHEN p_percent IS NULL THEN p_amount ELSE ROUND(p_amount * (1 - p_percent / 100), 2) END $$;

-- What a combo's raw total costs under its offer: a flat price never raises it (LEAST), a percent is combo_offer_amount. Used for DISPLAY (min / max / from).
CREATE OR REPLACE FUNCTION public.combo_offer_price(p_amount numeric, p_percent numeric, p_flat numeric)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$ SELECT CASE WHEN p_flat IS NOT NULL THEN LEAST(p_flat, p_amount) ELSE public.combo_offer_amount(p_amount, p_percent) END $$;

-- The ONE place a combo's per-line shares are computed (the writer, the reassign trigger and reschedule all call it), so they can never disagree.
-- p_raws = each line's raw price in display order. Percent: total_after = ROUND(total*(1-p/100),2), each line ROUND(raw*(1-p/100),2). Flat F: total_after =
-- LEAST(F, total) (never raises the price), each line ROUND(raw * total_after / total, 2) (proportional). Exact E (an overridden combo): total_after = E whatever the raws are, split proportionally. Either way the LAST line is total_after minus the lines
-- before it, so the shares add up to total_after to the paisa. No offer = the raws unchanged. Arithmetic only (no data access).
DROP FUNCTION IF EXISTS public.combo_line_shares(numeric[], numeric, numeric);
CREATE OR REPLACE FUNCTION public.combo_line_shares(p_raws numeric[], p_percent numeric, p_flat numeric, p_exact numeric DEFAULT NULL)
RETURNS numeric[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $$
DECLARE n int := COALESCE(array_length(p_raws, 1), 0); v_total numeric; v_after numeric; v_out numeric[] := '{}'; v_acc numeric := 0; v_s numeric; i int;
BEGIN
  IF n = 0 OR (p_percent IS NULL AND p_flat IS NULL AND p_exact IS NULL) THEN RETURN p_raws; END IF;
  SELECT SUM(x) INTO v_total FROM unnest(p_raws) x;
  v_after := CASE WHEN p_exact IS NOT NULL THEN p_exact WHEN p_flat IS NOT NULL THEN LEAST(p_flat, v_total) ELSE public.combo_offer_amount(v_total, p_percent) END;
  FOR i IN 1..n LOOP
    IF i = n THEN v_s := v_after - v_acc;
    ELSIF p_flat IS NOT NULL OR p_exact IS NOT NULL THEN v_s := CASE WHEN v_total > 0 THEN ROUND(p_raws[i] * v_after / v_total, 2) ELSE p_raws[i] END;
    ELSE v_s := public.combo_offer_amount(p_raws[i], p_percent);
    END IF;
    v_acc := v_acc + v_s;
    v_out := v_out || v_s;
  END LOOP;
  RETURN v_out;
END $$;

-- return type changes -> DROP + CREATE; the callers below are recreated in this same migration
DROP FUNCTION IF EXISTS public.combo_price_summary(uuid[]);
CREATE FUNCTION public.combo_price_summary(p_combo_ids uuid[])
RETURNS TABLE (combo_id uuid, step_count integer, missing_steps integer, min_total numeric, max_total numeric, offer_percent numeric, offer_flat numeric, price_override numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT c.combo_service_id,
         count(*)::int,
         (count(*) FILTER (WHERE r.unpriced))::int,
         -- an overridden combo costs its override whoever does the steps: that is both ends of the range (and the base an offer is taken off)
         COALESCE(max(cb.combo_price_override), sum(r.lo)),
         COALESCE(max(cb.combo_price_override), sum(r.hi)),
         max(CASE WHEN cb.offer_enabled AND cb.offer_type = 'percent' AND cb.offer_value > 0 AND cb.offer_value < 100 THEN cb.offer_value END),
         -- a flat price is an offer only while it is > 0 and below the combo's lowest possible price: its override, else the lowest sum of the steps (anything else would not lower the price)
         CASE WHEN max(CASE WHEN cb.offer_enabled AND cb.offer_type = 'fixed' AND cb.offer_value > 0 THEN cb.offer_value END) < COALESCE(max(cb.combo_price_override), sum(r.lo))
              THEN max(CASE WHEN cb.offer_enabled AND cb.offer_type = 'fixed' AND cb.offer_value > 0 THEN cb.offer_value END) END,
         max(cb.combo_price_override)
  FROM public.combo_package_components c
  JOIN public.services cb ON cb.id = c.combo_service_id
  JOIN public.services st ON st.id = c.service_id
  CROSS JOIN LATERAL (
    SELECT LEAST(st.price_npr, t.lo) AS lo, GREATEST(st.price_npr, t.hi) AS hi,
           (st.price_type IN ('no_default', 'calendar_only') AND t.lo IS NULL) AS unpriced
    FROM (SELECT min(stp.price_npr) AS lo, max(stp.price_npr) AS hi FROM public.service_tier_prices stp WHERE stp.service_id = st.id) t
  ) r
  WHERE c.combo_service_id = ANY (p_combo_ids)
  GROUP BY c.combo_service_id;
$$;
REVOKE ALL ON FUNCTION public.combo_price_summary(uuid[]) FROM PUBLIC, anon, authenticated;

-- The offer of ONE combo, for the line writer (which runs as the signed-in staff and so cannot call combo_price_summary). Returns nothing but the two numbers
-- the public list already shows (public_get_combo_offers).
DROP FUNCTION IF EXISTS public._combo_offer(uuid);
CREATE FUNCTION public._combo_offer(p_combo_id uuid)
RETURNS TABLE (offer_percent numeric, offer_flat numeric, price_override numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$ SELECT cs.offer_percent, cs.offer_flat, cs.price_override FROM public.combo_price_summary(ARRAY[p_combo_id]) cs $$;
REVOKE ALL ON FUNCTION public._combo_offer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._combo_offer(uuid) TO authenticated;

-- Same signature as 489. Only the combo branch changes: after-offer prices, is_on_offer, original_price_npr.
CREATE OR REPLACE FUNCTION public.public_get_bookable_services(p_org_slug text)
RETURNS TABLE(id uuid, name text, duration_minutes integer, price_npr numeric, description text, image_url text, category_name text, category_id uuid, category_display_order integer, effective_price_npr numeric, is_on_offer boolean, original_price_npr numeric, active_campaign_name text, is_combo boolean, price_type text, min_price numeric, max_price numeric, is_couple boolean)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    s.id,
    s.name,
    s.duration_minutes,
    CASE WHEN s.price_type = 'calendar_only' THEN NULL WHEN s.is_combo THEN public.combo_offer_price(cs.min_total, cs.offer_percent, cs.offer_flat) ELSE s.price_npr END AS price_npr,
    s.description,
    s.image_url,
    s.category AS category_name,
    sc.id      AS category_id,
    COALESCE(sc.display_order, 2147483647) AS category_display_order,
    CASE
      WHEN s.price_type = 'calendar_only' THEN NULL
      WHEN s.is_combo THEN public.combo_offer_price(cs.min_total, cs.offer_percent, cs.offer_flat)
      WHEN camp.discount_percent IS NOT NULL THEN ROUND(s.price_npr * (1 - camp.discount_percent / 100.0), 2)
      ELSE p.effective_price_npr
    END AS effective_price_npr,
    CASE
      WHEN s.is_combo THEN (s.price_type <> 'calendar_only' AND (cs.offer_percent IS NOT NULL OR cs.offer_flat IS NOT NULL))
      ELSE (camp.discount_percent IS NOT NULL OR p.is_on_offer)
    END AS is_on_offer,
    CASE
      WHEN s.price_type = 'calendar_only' THEN NULL
      WHEN s.is_combo THEN (CASE WHEN cs.offer_percent IS NOT NULL OR cs.offer_flat IS NOT NULL THEN cs.min_total END)
      WHEN camp.discount_percent IS NOT NULL THEN s.price_npr
      ELSE p.original_price_npr
    END AS original_price_npr,
    CASE WHEN s.is_combo THEN NULL ELSE camp.campaign_name END AS active_campaign_name,
    s.is_combo,
    CASE WHEN s.is_combo AND s.price_type <> 'calendar_only' THEN (CASE WHEN cs.offer_flat IS NULL AND cs.min_total IS DISTINCT FROM cs.max_total THEN 'tiered' ELSE 'fixed' END) ELSE s.price_type END AS price_type,
    CASE WHEN s.price_type = 'calendar_only' THEN NULL WHEN s.is_combo THEN public.combo_offer_price(cs.min_total, cs.offer_percent, cs.offer_flat) ELSE range.min_price END AS min_price,
    CASE WHEN s.price_type = 'calendar_only' THEN NULL WHEN s.is_combo THEN public.combo_offer_price(cs.max_total, cs.offer_percent, cs.offer_flat) ELSE range.max_price END AS max_price,
    s.is_couple
  FROM public.services s
  JOIN public.organizations o ON o.id = s.org_id
  LEFT JOIN public.service_categories sc
    ON sc.org_id = s.org_id
   AND sc.name = s.category
  CROSS JOIN LATERAL public.compute_service_offer_pricing(
    s.price_npr, s.offer_enabled, s.offer_type, s.offer_value,
    COALESCE(sc.offer_enabled, false), sc.offer_percent
  ) p
  LEFT JOIN LATERAL public.get_active_campaign_discount_percent(s.id, sc.id, s.org_id) camp ON true
  CROSS JOIN LATERAL public.service_price_range(s.id) range
  -- one call for every combo of the org (uncorrelated: evaluated once), never one per row
  LEFT JOIN public.combo_price_summary(
    (SELECT array_agg(x.id) FROM public.services x WHERE x.org_id = o.id AND x.is_combo)
  ) cs ON cs.combo_id = s.id AND s.is_combo
  WHERE o.slug = p_org_slug
    AND o.is_active = true
    AND s.is_active = true
    -- a combo with no steps, or a step with no price, is not offered online (the same rule the online writer enforces below)
    AND (NOT s.is_combo OR (cs.combo_id IS NOT NULL AND cs.missing_steps = 0))
  ORDER BY category_display_order, s.category, s.name;
$function$;

-- The exact % of each bookable combo that has an offer. Same rule as the list above (active org, active combo, every step priced, not calendar-only);
-- a combo without an offer has no row. Anon: the customer flow is anonymous. Returns nothing else.
DROP FUNCTION IF EXISTS public.public_get_combo_offers(text);
CREATE FUNCTION public.public_get_combo_offers(p_org_slug text)
RETURNS TABLE (combo_id uuid, offer_percent numeric, offer_flat numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT cs.combo_id, cs.offer_percent, cs.offer_flat
  FROM public.organizations o
  CROSS JOIN LATERAL public.combo_price_summary(
    (SELECT array_agg(x.id) FROM public.services x WHERE x.org_id = o.id AND x.is_combo AND x.is_active AND x.price_type <> 'calendar_only')
  ) cs
  WHERE o.slug = p_org_slug
    AND o.is_active = true
    AND cs.missing_steps = 0
    AND (cs.offer_percent IS NOT NULL OR cs.offer_flat IS NOT NULL);
$$;
REVOKE ALL ON FUNCTION public.public_get_combo_offers(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_get_combo_offers(text) TO anon, authenticated;

DROP FUNCTION IF EXISTS public.service_combo_prices();
CREATE FUNCTION public.service_combo_prices()
RETURNS TABLE (combo_id uuid, step_count integer, missing_steps integer, min_total numeric, max_total numeric, offer_percent numeric, offer_flat numeric, price_override numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT cs.combo_id, cs.step_count, cs.missing_steps, cs.min_total, cs.max_total, cs.offer_percent, cs.offer_flat, cs.price_override
  FROM public.combo_price_summary(
    (SELECT array_agg(x.id) FROM public.services x WHERE x.org_id = public.get_user_org_id() AND x.is_combo)
  ) cs
  WHERE NOT public.caller_hides_prices();
$$;
REVOKE ALL ON FUNCTION public.service_combo_prices() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_combo_prices() TO authenticated;

-- Shared writer: the 487 body, except the lines are written at the offer price. p_override: the staff availability-override reason (NULL online).
CREATE OR REPLACE FUNCTION public._combo_write_lines(p_booking_id uuid, p_items jsonb, p_override text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_pct numeric;
  v_flat numeric;
  v_over numeric;
  v_fixed numeric;
BEGIN
  -- Callable only from the insert trigger when the caller is a signed-in role. The grant to authenticated exists so the trigger (which runs as
  -- the inserting staff) can reach this, but PostgREST would expose it as /rpc too: a direct call has pg_trigger_depth() = 0 and is refused, so
  -- it can never write lines onto, or reprice, an existing booking. (Chosen over "xmin = current transaction": a row inserted inside a
  -- subtransaction, e.g. a plpgsql EXCEPTION block, carries the subtransaction's xid, so an xmin test is fragile; trigger depth is not.)
  -- The online RPC is SECURITY DEFINER, so its current_user is the owner and it keeps its own guards (created_by NULL, no lines, not paid).
  IF current_user IN ('authenticated', 'anon') THEN
    IF pg_trigger_depth() = 0
       OR EXISTS (SELECT 1 FROM public.booking_combo_items WHERE booking_id = p_booking_id)
       OR NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = p_booking_id AND created_by IS NOT DISTINCT FROM auth.uid()) THEN
      RAISE EXCEPTION 'COMBO_NOT_ALLOWED: Combo steps can only be written while the booking is being created.';
    END IF;
  END IF;

  -- ZNLY-639: from here the column guards (bookings / booking_combo_items) let this function's own writes through; nothing else can set the flag.
  PERFORM set_config('app.booking_guard_skip', 'combo_lines', true);

  -- A step without a price is refused, never saved at 0 (service_price_for_therapist is NULL only for an unknown service).
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) AS item
             WHERE public.service_price_for_therapist((item->>'service_id')::uuid, NULLIF(item->>'therapist_id', '')::uuid) IS NULL) THEN
    RAISE EXCEPTION 'COMBO_PRICE_MISSING: A step in this combo has no price set. Set the service price first.';
  END IF;

  -- ZNLY-582: a combo's lines are checked as a set before any is written. For an online booking every line's staff is the one copied from the booking. The same rule as
  -- comboInheritProblems (src/utils/comboLines.js): a copied staff can't take a line overlapping an earlier line of this booking they
  -- are already on (unless the booking allows overlap), and can't take a line whose service they don't do. Refused with a clear code;
  -- the booking is written in the same statement (migration 481), so nothing is half-written. Set-based, before any line is written.
  IF NOT COALESCE((SELECT b.allows_overlap FROM public.bookings b WHERE b.id = p_booking_id), false) AND EXISTS (
    WITH it AS (
      SELECT (item->>'display_order')::int AS ord, NULLIF(item->>'therapist_id', '')::uuid AS tid,
             (item->>'date')::date + (item->>'start_time')::time AS s,
             (item->>'date')::date + (item->>'start_time')::time + s.duration_minutes * interval '1 minute' AS e
      FROM jsonb_array_elements(p_items) AS item
      JOIN public.services s ON s.id = (item->>'service_id')::uuid
    )
    SELECT 1 FROM it a JOIN it b ON b.tid = a.tid AND b.ord < a.ord AND b.s < a.e AND a.s < b.e
  ) THEN
    RAISE EXCEPTION 'COMBO_STAFF_CLASH: Two steps of this combo run at the same time, so they need two staff members.';
  END IF;

  -- ZNLY-583: the booking's own lines alone need more places in one room than it has (most lines running at one instant > capacity).
  -- Same counting as _room_places_used for sibling lines. Other bookings in the room are the line trigger's job (ROOM_AT_CAPACITY).
  IF EXISTS (
    WITH it AS (
      SELECT x.n, NULLIF(x.item->>'room_id', '')::uuid AS rid,
             (x.item->>'date')::date + (x.item->>'start_time')::time AS s,
             (x.item->>'date')::date + (x.item->>'start_time')::time + s.duration_minutes * interval '1 minute' AS e
      FROM jsonb_array_elements(p_items) WITH ORDINALITY AS x(item, n)
      JOIN public.services s ON s.id = (x.item->>'service_id')::uuid
    )
    -- per line a: how many lines (a included) are running in its room at the instant a starts
    SELECT 1 FROM it a JOIN it b ON b.rid = a.rid AND b.s <= a.s AND a.s < b.e
    JOIN public.rooms r ON r.id = a.rid
    GROUP BY a.n, r.capacity
    HAVING count(*) > COALESCE(r.capacity, 1)
  ) THEN
    RAISE EXCEPTION 'COMBO_ROOM_FULL: Steps of this combo running at the same time need more places than the room has.';
  END IF;

  -- The combo's own offer (both NULL = none): percent, or a flat price below the lowest possible sum (the rules of combo_price_summary).
  SELECT o.offer_percent, o.offer_flat, o.price_override INTO v_pct, v_flat, v_over
    FROM public.bookings b CROSS JOIN LATERAL public._combo_offer(b.service_id) o
   WHERE b.id = p_booking_id;
  -- An overridden combo is charged its override (less the offer taken off it): ONE exact total, whatever the steps cost, recorded as fixed_total on every line.
  IF v_over IS NOT NULL THEN
    v_fixed := COALESCE(v_flat, public.combo_offer_amount(v_over, v_pct));
    v_pct := NULL; v_flat := NULL;
  END IF;

  -- Eligibility is judged by the line's own guard (check_therapist_booking_guards, via trg_0_d_combo_item_availability_check), the one
  -- authority for it: its refusal is renamed for a combo line. Any other refusal passes through unchanged.
  -- ORDER BY room: every combo writer takes the room locks in the same order (see header).
  BEGIN
    INSERT INTO public.booking_combo_items (
      booking_id, component_id, service_id, therapist_id, room_id,
      display_order, date, start_time, commission_weight, base_share_amount, availability_override_reason, offer_percent, offer_flat, fixed_total
    )
    WITH it AS (
      SELECT item,
             (item->>'display_order')::int AS ord,
             public.service_price_for_therapist((item->>'service_id')::uuid, NULLIF(item->>'therapist_id', '')::uuid) AS raw
      FROM jsonb_array_elements(p_items) AS item
    ),
    sc AS (SELECT it.*, row_number() OVER (ORDER BY ord) AS rn FROM it),
    -- no offer: the shares are the raws (identical to 487). Offer: combo_line_shares (the last line absorbs the rounding).
    sh AS (SELECT public.combo_line_shares((SELECT array_agg(raw ORDER BY ord) FROM it), v_pct, v_flat, v_fixed) AS a),
    fin AS (SELECT sc.*, sh.a[sc.rn] AS share FROM sc CROSS JOIN sh)
    SELECT
      p_booking_id,
      NULLIF(item->>'component_id', '')::uuid,
      (item->>'service_id')::uuid,
      NULLIF(item->>'therapist_id', '')::uuid,
      NULLIF(item->>'room_id', '')::uuid,
      ord,
      (item->>'date')::date,
      (item->>'start_time')::time,
      1,
      share,
      p_override,
      v_pct,
      v_flat,
      v_fixed
    FROM fin
    ORDER BY NULLIF(item->>'room_id', '')::uuid NULLS LAST;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'THERAPIST_NOT_ELIGIBLE:%' THEN
      RAISE EXCEPTION 'COMBO_STAFF_NOT_ELIGIBLE: %', split_part(SQLERRM, 'THERAPIST_NOT_ELIGIBLE: ', 2);
    END IF;
    RAISE;
  END;

  UPDATE public.bookings
  SET base_amount = (
    SELECT COALESCE(SUM(base_share_amount), 0)
    FROM public.booking_combo_items
    WHERE booking_id = p_booking_id
  )
  WHERE id = p_booking_id;

  IF p_override IS NOT NULL THEN
    UPDATE public.booking_combo_items SET availability_override_reason = NULL
     WHERE booking_id = p_booking_id AND availability_override_reason IS NOT NULL;
  END IF;
  PERFORM set_config('app.booking_guard_skip', 'off', true);
END;
$function$;
REVOKE ALL ON FUNCTION public._combo_write_lines(uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._combo_write_lines(uuid, jsonb, text) TO authenticated;

-- Re-splits a booking's FIXED total (a flat-price offer, or an overridden combo's price) over its lines' CURRENT raw prices (staff / tier changed): flat -> total_after =
-- LEAST(F, new raw sum); fixed_total -> exactly that total. Both through combo_line_shares, so the shares add up to it exactly. The numbers are the ones the booking was
-- written with (booking_combo_items.offer_flat / fixed_total); a booking with neither = nothing to do. Lines only: the caller updates bookings.
-- shortcut: every line's raw is re-read at TODAY's price, so a price edited after booking moves such a booking's other lines too (a percent booking re-prices only the
-- changed line); one number for the whole booking can't be split without all raws. Internal: owner-only.
DROP FUNCTION IF EXISTS public._combo_reprice_flat(uuid);
CREATE OR REPLACE FUNCTION public._combo_reprice_lines(p_booking_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_flat numeric; v_fixed numeric;
BEGIN
  SELECT max(offer_flat), max(fixed_total) INTO v_flat, v_fixed FROM public.booking_combo_items WHERE booking_id = p_booking_id;
  IF v_flat IS NULL AND v_fixed IS NULL THEN RETURN; END IF;
  WITH l AS (
    SELECT id, display_order, COALESCE(public.service_price_for_therapist(service_id, therapist_id), 0) AS raw
      FROM public.booking_combo_items WHERE booking_id = p_booking_id
  ), a AS (
    SELECT array_agg(id ORDER BY display_order) AS ids, public.combo_line_shares(array_agg(raw ORDER BY display_order), NULL, v_flat, v_fixed) AS sh FROM l
  )
  UPDATE public.booking_combo_items ci SET base_share_amount = a.sh[u.i]
    FROM a, unnest(a.ids) WITH ORDINALITY AS u(id, i)
   WHERE ci.id = u.id AND ci.base_share_amount IS DISTINCT FROM a.sh[u.i];
END $$;
REVOKE ALL ON FUNCTION public._combo_reprice_lines(uuid) FROM PUBLIC, anon, authenticated;

-- 382 body, except the changed line is re-priced with the booking's own recorded offer: a percent (booking_combo_items.offer_percent) re-prices that line; a flat
-- price or an overridden combo's total re-splits over all lines (_combo_reprice_lines). NULL = none = new_raw as in 382.
CREATE OR REPLACE FUNCTION public.trg_combo_item_tier_reprice() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_total numeric(10,2); v_share numeric(10,2);
BEGIN
  IF NEW.therapist_id IS NOT DISTINCT FROM OLD.therapist_id THEN RETURN NULL; END IF;
  IF current_setting('app.admin_correction', true) = 'on' OR public._booking_price_locked(NEW.booking_id) THEN RETURN NULL; END IF;
  IF OLD.offer_flat IS NOT NULL OR OLD.fixed_total IS NOT NULL THEN
    PERFORM public._combo_reprice_lines(NEW.booking_id);
  ELSE
    v_share := public.combo_offer_amount(COALESCE(public.service_price_for_therapist(NEW.service_id, NEW.therapist_id), 0), OLD.offer_percent);
    UPDATE public.booking_combo_items SET base_share_amount = v_share WHERE id = NEW.id AND base_share_amount IS DISTINCT FROM v_share;
  END IF;
  SELECT COALESCE(SUM(base_share_amount), 0) INTO v_total FROM public.booking_combo_items WHERE booking_id = NEW.booking_id;
  UPDATE public.bookings SET base_amount = v_total, discount_amount = LEAST(discount_amount, v_total), final_amount = v_total - LEAST(discount_amount, v_total)
   WHERE id = NEW.booking_id AND base_amount IS DISTINCT FROM v_total;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.trg_combo_item_tier_reprice() FROM PUBLIC, anon, authenticated;

-- The three line columns above carry the booking's price: _combo_reprice_lines / trg_combo_item_tier_reprice read them and write bookings.base_amount as the definer,
-- skipping the discount limit (496). The staff RLS policy on booking_combo_items is FOR ALL and authenticated has UPDATE on every column, so a client could set
-- fixed_total = 1 and then assign a team member to a step. 497's guard (base_share_amount only) is extended to the three columns, with its same exemption,
-- and to the three that decide WHICH booking / service a line is priced as: booking_id (move a flat-offer line into a dearer booking, then reprice: the booking drops to the
-- offer), service_id (point the lines at a 1-rupee service, then reprice) and component_id. No client code writes them (the app's only client write to this table is
-- availability_override_reason). The exemption is the 497 one: a session that is not a client role (the definer functions, the reprice trigger, reschedule_booking) or the combo
-- writer's own flag. Everything else in the 497 body is kept.
CREATE OR REPLACE FUNCTION public.enforce_combo_item_column_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $fn$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') OR current_setting('app.booking_guard_skip', true) = 'combo_lines' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;   -- a BEFORE DELETE trigger that returned NEW (null) would cancel the delete
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '%', 'COLUMN_NOT_ALLOWED: A combo step cannot be removed by hand.' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'INSERT' OR NEW.base_share_amount IS DISTINCT FROM OLD.base_share_amount
     OR NEW.offer_percent IS DISTINCT FROM OLD.offer_percent OR NEW.offer_flat IS DISTINCT FROM OLD.offer_flat OR NEW.fixed_total IS DISTINCT FROM OLD.fixed_total
     OR NEW.booking_id IS DISTINCT FROM OLD.booking_id OR NEW.service_id IS DISTINCT FROM OLD.service_id OR NEW.component_id IS DISTINCT FROM OLD.component_id THEN
    RAISE EXCEPTION '%', 'COLUMN_NOT_ALLOWED: The price of a combo step is set by the system.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$fn$;
-- DELETE: 497 attached the guard to INSERT OR UPDATE only. A client could delete one of a booking's lines and then assign a person: the reprice trigger re-sums the lines left and the
-- base drops, skipping the discount limit (pre-existing since 520). Only the cascade of a booking delete (ON DELETE CASCADE, run as the table owner, tested) and the definer functions
-- delete lines; no src file does. So the guard trigger now fires on DELETE too, with the same exemption.
DROP TRIGGER IF EXISTS trg_zzz_combo_item_column_guard ON public.booking_combo_items;
CREATE TRIGGER trg_zzz_combo_item_column_guard BEFORE INSERT OR UPDATE OR DELETE ON public.booking_combo_items
  FOR EACH ROW EXECUTE FUNCTION public.enforce_combo_item_column_guard();

-- reschedule_booking: the 519 body (moved_to_id, owner carry, marketplace columns), except each carried combo line keeps its offer_percent / offer_flat (and a flat price is re-split once all lines are in, only when a person moved: a time-only reschedule keeps the saved shares). bookings has no link to the booking a reschedule came from,
-- so a trigger could not recover it; without this the new booking's lines had NULL and a later staff reassign re-priced them with no offer. Grants as 519.
CREATE OR REPLACE FUNCTION public.reschedule_booking(p_booking_id uuid, p_date date, p_start_time time without time zone, p_therapist_id uuid, p_room_id uuid, p_reason text, p_override_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  v_role            user_role := get_user_role();
  v_org             uuid      := get_user_org_id();
  v_orig            record;
  v_branch_org      uuid;
  v_room_id         uuid;
  v_new_id          uuid := gen_random_uuid();
  v_new_number      text;
  v_therapist_name  text;
  v_room_name       text;
  v_base            numeric(10,2);
  v_discount        numeric(10,2);
  v_override        text := NULLIF(btrim(COALESCE(p_override_reason, '')), '');
  v_delta           interval;
  v_os              interval;
  v_oe              interval;
  x                 record;
  v_line            record;
  v_line_id         uuid;
  v_moved           boolean := false;
  v_total           numeric(10,2);
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('staff', 'manager', 'admin') THEN
    RAISE EXCEPTION 'reschedule_booking: staff, manager, or admin role required';
  END IF;

  SELECT * INTO v_orig FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'reschedule_booking: booking % not found', p_booking_id;
  END IF;

  SELECT br.org_id INTO v_branch_org FROM public.branches br WHERE br.id = v_orig.branch_id;
  IF v_branch_org IS DISTINCT FROM v_org THEN
    RAISE EXCEPTION 'reschedule_booking: booking does not belong to your organization';
  END IF;

  IF v_role <> 'admin' AND NOT (v_orig.branch_id = ANY (get_user_branch_ids())) THEN
    RAISE EXCEPTION 'reschedule_booking: booking is not at one of your branches';
  END IF;

  IF v_orig.status IN ('Completed', 'Cancelled', 'No Show') THEN
    RAISE EXCEPTION 'reschedule_booking: cannot reschedule a % booking', v_orig.status
      USING ERRCODE = 'P0002';
  END IF;

  IF v_orig.is_locked THEN
    RAISE EXCEPTION 'DAY_LOCKED: This day has been closed. No further modifications allowed.'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_orig.payment_status IN ('paid', 'partial') THEN
    RAISE EXCEPTION 'BOOKING_PAID: This booking is already paid — cancel and refund it explicitly, or collect the difference, before rescheduling.'
      USING ERRCODE = 'P0006';
  END IF;

  -- ZNLY-706: the new main person cannot be one of the extra people already on this booking (they would sit on it twice).
  IF p_therapist_id IS NOT NULL AND p_therapist_id IS DISTINCT FROM v_orig.therapist_id
     AND EXISTS (SELECT 1 FROM public.booking_therapists bt WHERE bt.booking_id = p_booking_id AND bt.therapist_id = p_therapist_id) THEN
    RAISE EXCEPTION 'ALREADY_ON_BOOKING: % is already on this booking. Pick another person, or swap them first.',
      (SELECT name FROM public.therapists WHERE id = p_therapist_id)
      USING ERRCODE = 'P0707';
  END IF;

  -- ZNLY-706: every extra person keeps their own offset and length, so the whole move is shifted by the main person's move. A slice that
  -- would start before 00:00 or end at/after 24:00 is refused here, before anything is written.
  v_delta := p_start_time - v_orig.start_time;
  FOR x IN SELECT bt.therapist_id, COALESCE(bt.start_time, v_orig.start_time) AS s, COALESCE(bt.end_time, v_orig.end_time) AS e
             FROM public.booking_therapists bt
            WHERE bt.booking_id = p_booking_id AND bt.therapist_id IS DISTINCT FROM v_orig.therapist_id LOOP
    v_os := (x.s - '00:00'::time) + v_delta;
    v_oe := (x.e - '00:00'::time) + v_delta;
    IF v_os < interval '0' OR v_oe >= interval '24 hours' THEN
      RAISE EXCEPTION 'SLICE_PAST_MIDNIGHT: % would start before midnight or run past it at that time. Choose an earlier or later start time.',
        (SELECT name FROM public.therapists WHERE id = x.therapist_id)
        USING ERRCODE = 'P0706';
    END IF;
  END LOOP;

  -- ZNLY-709: the same for the combo lines (their own start/end shift by the move too).
  FOR x IN SELECT ci.therapist_id, ci.start_time AS s, ci.end_time AS e
             FROM public.booking_combo_items ci
            WHERE ci.booking_id = p_booking_id AND ci.start_time IS NOT NULL AND ci.end_time IS NOT NULL LOOP
    v_os := (x.s - '00:00'::time) + v_delta;
    v_oe := (x.e - '00:00'::time) + v_delta;
    IF v_os < interval '0' OR v_oe >= interval '24 hours' THEN
      RAISE EXCEPTION 'SLICE_PAST_MIDNIGHT: % would start before midnight or run past it at that time. Choose an earlier or later start time.',
        COALESCE((SELECT name FROM public.therapists WHERE id = x.therapist_id), 'A step of this booking')
        USING ERRCODE = 'P0706';
    END IF;
  END LOOP;

  -- Keep the original's room when the caller doesn't name one (therapist-column
  -- drop), matching createBooking's intent without duplicating its auto-assign
  -- search. bookings.room_id is NOT NULL, so v_orig.room_id is always set.
  v_room_id := COALESCE(p_room_id, v_orig.room_id);

  IF p_therapist_id IS NOT NULL THEN
    SELECT name INTO v_therapist_name FROM public.therapists WHERE id = p_therapist_id;
  END IF;
  IF v_room_id IS NOT NULL THEN
    SELECT name INTO v_room_name FROM public.rooms WHERE id = v_room_id;
  END IF;

  -- ZNLY-208: a tiered service is priced from the NEW team member's tier (nobody assigned / no tier = the standard price). Combo
  -- bookings keep their per-part prices. Nothing is paid here (guard above), so the price is free to move. A rupee discount stays
  -- a discount on top of the new price and never exceeds it.
  v_base := v_orig.base_amount;
  IF EXISTS (SELECT 1 FROM public.services s WHERE s.id = v_orig.service_id AND s.price_type = 'tiered')
     AND NOT EXISTS (SELECT 1 FROM public.booking_combo_items ci WHERE ci.booking_id = v_orig.id) THEN
    v_base := public.service_price_for_therapist(v_orig.service_id, p_therapist_id);
  END IF;
  v_discount := LEAST(v_orig.discount_amount, v_base);

  -- Cancel the original BEFORE inserting the new row: this releases its room and
  -- therapist so the new row's INSERT is checked against excl_therapist_overlap /
  -- check_room_capacity without the original still holding the slot it's moving
  -- out of. Same transaction, so atomicity is unchanged.
  UPDATE public.bookings
  SET status = 'Cancelled', cancellation_reason = p_reason, moved_to_id = v_new_id
  WHERE id = p_booking_id;

  -- ZNLY-710: the status change above makes the old lines booking_active = false (trg_bookings_sync_combo_active), so they leave
  -- excl_combo_item_therapist_overlap and a move that overlaps the old time works. Their times are kept.

  -- Bypass trg_bookings_require_phone (migration-263) for this one copy-forward
  -- INSERT: v_orig.customer_phone may be blank on a pre-migration booking, and
  -- rescheduling it must keep working exactly as before. SET LOCAL is
  -- transaction-scoped and resets automatically — nothing leaks past this call.
  PERFORM set_config('app.skip_phone_check', 'on', true);
  -- the moved booking keeps the staff-overlap stamp of the one it replaces (the stamp trigger honours this, then it is cleared)
  PERFORM set_config('app.overlap_stamp', v_orig.allows_overlap::text, true);
  PERFORM set_config('app.extra_ok', 'on', true);  -- ZNLY-407: the copy keeps the original's extra minutes
  PERFORM set_config('app.owner_carry', 'on', true);  -- ZNLY-777: the copy keeps the original's owner, including "no owner" (no backfill)

  -- New booking: same branch/service/customer/pricing/discount as the original;
  -- date/start_time/therapist/room take the new values. Status starts Pending —
  -- triggers compute end_time, start/end_datetime, final_amount, booking_number.
  INSERT INTO public.bookings (
    id, branch_id, room_id, service_id, therapist_id,
    customer_name, customer_email, customer_phone, customer_gender,
    date, start_time, status,
    special_requests, payment_status,
    base_amount, discount_amount, discount_status, discount_approved_by,
    discount_reason, discount_requested_by, discount_requested_to,
    customer_id, service_name_snapshot, service_duration_snapshot,
    service_price_snapshot, service_category_snapshot,
    therapist_name_snapshot, room_name_snapshot,
    created_by, booking_group_id, referred_by,
    referral_commission_type, referral_commission_value,
    customer_account_id, referral_source, referral_source_detail,
    due_holder_name, companion_name, companion_phone, availability_override_reason,
    visit_id, extra_minutes, booking_source, marketplace_owner_email
  )
  VALUES (
    v_new_id, v_orig.branch_id, v_room_id, v_orig.service_id, p_therapist_id,
    v_orig.customer_name, v_orig.customer_email, v_orig.customer_phone, v_orig.customer_gender,
    p_date, p_start_time, 'Pending',
    v_orig.special_requests, 'unpaid',
    v_base, v_discount, v_orig.discount_status, v_orig.discount_approved_by,
    v_orig.discount_reason, v_orig.discount_requested_by, v_orig.discount_requested_to,
    v_orig.customer_id, v_orig.service_name_snapshot, v_orig.service_duration_snapshot,
    v_orig.service_price_snapshot, v_orig.service_category_snapshot,
    v_therapist_name, v_room_name,
    auth.uid(), v_orig.booking_group_id, v_orig.referred_by,
    v_orig.referral_commission_type, v_orig.referral_commission_value,
    v_orig.customer_account_id, v_orig.referral_source, v_orig.referral_source_detail,
    v_orig.due_holder_name, v_orig.companion_name, v_orig.companion_phone, v_override,
    v_orig.visit_id, v_orig.extra_minutes, v_orig.booking_source, v_orig.marketplace_owner_email
  );

  PERFORM set_config('app.overlap_stamp', '', true);
  PERFORM set_config('app.extra_ok', '', true);
  PERFORM set_config('app.owner_carry', '', true);

  -- ZNLY-706: carry every extra person of the original onto the new booking (the main person's row was written by
  -- trg_sync_booking_therapists_from_booking). Time: shifted by the move (same offset and length). Room: the person keeps their own room;
  -- one that followed the booking's room (their room is NULL, or was the booking's own room) follows it to the new room. The junction guards
  -- (availability / overlap) judge each row, so a busy person refuses the whole call and nothing is written.
  INSERT INTO public.booking_therapists (booking_id, therapist_id, start_time, end_time, room_id, availability_override_reason, assigned_at)
  SELECT v_new_id, bt.therapist_id,
         p_start_time + ((COALESCE(bt.start_time, v_orig.start_time) - v_orig.start_time)),
         p_start_time + ((COALESCE(bt.end_time, v_orig.end_time) - v_orig.start_time)),
         CASE WHEN bt.room_id = v_orig.room_id THEN v_room_id ELSE bt.room_id END,
         v_override, bt.assigned_at
    FROM public.booking_therapists bt
   WHERE bt.booking_id = p_booking_id AND bt.therapist_id IS DISTINCT FROM v_orig.therapist_id AND bt.therapist_id IS DISTINCT FROM p_therapist_id
   ORDER BY bt.assigned_at, bt.therapist_id;
  UPDATE public.booking_therapists SET availability_override_reason = NULL WHERE booking_id = v_new_id AND availability_override_reason IS NOT NULL;

  -- ZNLY-709: carry every combo line, with the offer % / flat price it was written with (522), so a later reassign keeps the discounted share (the tier-reprice trigger reads OLD.offer_percent). The line's person is the original's unless it was the original main person and a new main is named: then the
  -- line is written without a person and the new one is set by an UPDATE, so the tier-reprice trigger prices it. ORDER BY room: combo writers
  -- take room locks in one order (migration 487). end_time / datetimes are computed by trg_0_compute_combo_item_datetimes.
  FOR v_line IN SELECT ci.*, (ci.therapist_id IS NOT NULL AND ci.therapist_id = v_orig.therapist_id
                              AND p_therapist_id IS NOT NULL AND p_therapist_id <> v_orig.therapist_id) AS moves
                  FROM public.booking_combo_items ci WHERE ci.booking_id = p_booking_id
                 ORDER BY ci.room_id NULLS LAST, ci.display_order LOOP
    INSERT INTO public.booking_combo_items (booking_id, component_id, service_id, therapist_id, room_id, display_order, date, start_time,
                                            commission_weight, base_share_amount, availability_override_reason, offer_percent, offer_flat, fixed_total)
    VALUES (v_new_id, v_line.component_id, v_line.service_id,
            CASE WHEN v_line.moves THEN NULL ELSE v_line.therapist_id END,
            CASE WHEN v_line.room_id = v_orig.room_id THEN v_room_id ELSE v_line.room_id END,
            v_line.display_order, p_date, v_line.start_time + v_delta,
            v_line.commission_weight, v_line.base_share_amount, v_override, v_line.offer_percent, v_line.offer_flat, v_line.fixed_total)
    RETURNING id INTO v_line_id;
    IF v_line.moves THEN
      v_moved := true;
      UPDATE public.booking_combo_items SET therapist_id = p_therapist_id WHERE id = v_line_id;
    END IF;
  END LOOP;
  UPDATE public.booking_combo_items SET availability_override_reason = NULL WHERE booking_id = v_new_id AND availability_override_reason IS NOT NULL;
  -- 522: a flat price is split over ALL lines, but a re-priced line above ran the split on the lines copied so far: redo it on the complete set (no-op without a flat price).
  -- Only when a person moved: a time-only reschedule keeps the saved shares (a percent booking already does), it must not re-read today's prices.
  IF v_moved THEN PERFORM public._combo_reprice_lines(v_new_id); END IF;
  -- the total of a combo booking is the sum of its line shares (as migration 487 and the reprice trigger keep it): lines copied after a re-priced one must count
  SELECT SUM(base_share_amount) INTO v_total FROM public.booking_combo_items WHERE booking_id = v_new_id;
  -- ZNLY-710b: cap the ORIGINAL discount against the completed total. trg_combo_item_tier_reprice capped it against the lines copied so far,
  -- so a re-priced first line could cut it; run when the base OR the discount is off (the total may end equal to the old one).
  IF v_total IS NOT NULL THEN
    UPDATE public.bookings SET base_amount = v_total, discount_amount = LEAST(v_orig.discount_amount, v_total), final_amount = v_total - LEAST(v_orig.discount_amount, v_total)
     WHERE id = v_new_id AND (base_amount IS DISTINCT FROM v_total OR discount_amount IS DISTINCT FROM LEAST(v_orig.discount_amount, v_total));
  END IF;

  -- the reason only authorises THIS insert; never leave it on the row
  UPDATE public.bookings SET availability_override_reason = NULL WHERE id = v_new_id AND availability_override_reason IS NOT NULL;

  SELECT booking_number INTO v_new_number FROM public.bookings WHERE id = v_new_id;

  RETURN jsonb_build_object('id', v_new_id, 'booking_number', v_new_number);
END;
$function$;
REVOKE ALL ON FUNCTION public.reschedule_booking(uuid, date, time without time zone, uuid, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reschedule_booking(uuid, date, time without time zone, uuid, uuid, text, text) TO authenticated, service_role;

INSERT INTO public.schema_migrations (version, name)
VALUES ('522', 'combo-offer')
ON CONFLICT (version) DO NOTHING;
COMMIT;
