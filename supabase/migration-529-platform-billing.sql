-- Platform billing: plans, rates per sales type, and one ledger of charges, payments and discounts.
-- Old org_commission_rates / org_commission_collections are left untouched (history).
-- RLS on with no policies: reachable only through the platform-admin RPCs below.

CREATE TABLE IF NOT EXISTS public.platform_plan_prices (
  plan  text PRIMARY KEY CHECK (plan IN ('Solo', 'Team', 'Business')),
  price numeric(10,2) NOT NULL CHECK (price > 0)
);
INSERT INTO public.platform_plan_prices VALUES ('Solo', 999), ('Team', 5999), ('Business', 14999) ON CONFLICT (plan) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.platform_settings (
  id             boolean PRIMARY KEY DEFAULT true CHECK (id),
  commission_vat boolean NOT NULL DEFAULT false,
  due_days       int NOT NULL DEFAULT 15 CHECK (due_days > 0)
);
INSERT INTO public.platform_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.platform_billing (
  org_id         uuid PRIMARY KEY REFERENCES public.organizations(id),
  plan           text CHECK (plan IN ('Solo', 'Team', 'Business', 'Enterprise')),
  yearly         boolean NOT NULL DEFAULT false,
  price          numeric(10,2),  -- monthly unit price kept from when they subscribed
  next_plan      text,
  commission_vat boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.platform_rates (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES public.organizations(id),
  name       text NOT NULL,
  applies_to text CHECK (applies_to IN ('Services', 'Products', 'Memberships', 'Vouchers', 'All sales')), -- NULL = fixed NPR a month
  value      numeric(10,2) NOT NULL CHECK (value > 0 AND (applies_to IS NULL OR value <= 100)),
  from_month date NOT NULL CHECK (extract(day FROM from_month) = 1),
  to_month   date CHECK (to_month IS NULL OR to_month >= from_month),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_platform_rates_org ON public.platform_rates (org_id);

CREATE TABLE IF NOT EXISTS public.platform_ledger (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES public.organizations(id),
  kind       text NOT NULL CHECK (kind IN ('charge', 'payment', 'discount')),
  entry_date date NOT NULL,
  what       text NOT NULL,
  amount     numeric(12,2) NOT NULL CHECK (amount > 0),
  due        date,
  month      date,  -- set only on commission bills
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  CHECK (kind <> 'charge' OR due IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_platform_ledger_org ON public.platform_ledger (org_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_platform_ledger_month ON public.platform_ledger (org_id, month) WHERE month IS NOT NULL;

ALTER TABLE public.platform_plan_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_settings    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_billing     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_rates       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_ledger      ENABLE ROW LEVEL SECURITY;

-- Sales of one org in one month, by type. Same exclusions as platform_org_sales_base (wallet spend is not counted twice).
-- shortcut: products = counter sales only (booking_id IS NULL), so a product on a booking bill counts once, under Services.
CREATE OR REPLACE FUNCTION public.platform_month_sales(p_org uuid, p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET plan_cache_mode TO force_custom_plan AS $$
DECLARE v_end date := (p_month + interval '1 month')::date;
BEGIN
  RETURN jsonb_build_object(
    'Services', (SELECT COALESCE(SUM(p.amount), 0) FROM payments p
                 JOIN bookings b ON b.id = p.booking_id JOIN branches br ON br.id = b.branch_id
                 WHERE br.org_id = p_org AND b.payment_status = 'paid' AND b.date >= p_month AND b.date < v_end
                   AND p.payment_mode NOT IN ('Membership','ReferralWallet','VoucherWallet','ReferralVoucher','SessionPackage')),
    'Products', (SELECT COALESCE(SUM(s.total_amount), 0) FROM product_sales s
                 WHERE s.org_id = p_org AND s.booking_id IS NULL AND s.refunded_at IS NULL
                   AND (s.created_at AT TIME ZONE 'Asia/Kathmandu') >= p_month AND (s.created_at AT TIME ZONE 'Asia/Kathmandu') < v_end
                   AND s.payment_mode NOT IN ('Membership','ReferralWallet','VoucherWallet','ReferralVoucher','SessionPackage')),
    'Memberships', (SELECT COALESCE(SUM(m.amount), 0) FROM membership_transactions m
                 WHERE m.org_id = p_org AND m.kind = 'deposit'
                   AND (m.created_at AT TIME ZONE 'Asia/Kathmandu') >= p_month AND (m.created_at AT TIME ZONE 'Asia/Kathmandu') < v_end),
    'Vouchers', (SELECT COALESCE(SUM(v.actual_price), 0) FROM vouchers v
                 WHERE v.org_id = p_org AND v.issued_date >= p_month AND v.issued_date < v_end));
END $$;

-- Commission for one month from the rates in force then (latest start wins per name). Before VAT, whole rupees.
CREATE OR REPLACE FUNCTION public.platform_month_commission(p_org uuid, p_month date)
RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE s jsonb := platform_month_sales(p_org, p_month);
BEGIN
  RETURN (
    SELECT round(COALESCE(SUM(CASE
      WHEN r.applies_to IS NULL THEN r.value
      WHEN r.applies_to = 'All sales' THEN (SELECT SUM(x.value::numeric) FROM jsonb_each_text(s) x) * r.value / 100
      ELSE (s->>r.applies_to)::numeric * r.value / 100 END), 0))
    FROM (SELECT DISTINCT ON (name) * FROM platform_rates
          WHERE org_id = p_org AND from_month <= p_month AND (to_month IS NULL OR p_month < to_month)
          ORDER BY name, from_month DESC, created_at DESC) r);
END $$;

CREATE OR REPLACE FUNCTION public.platform_assert_admin()
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501'; END IF;
END $$;

-- Everything the admin screens read, in one call: last 12 months of sales per business.
-- shortcut: sales are computed per business and month on each load; add a monthly rollup table past ~100 businesses.
CREATE OR REPLACE FUNCTION public.platform_billing_data()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public SET plan_cache_mode TO force_custom_plan AS $$
DECLARE v_month date := date_trunc('month', now() AT TIME ZONE 'Asia/Kathmandu')::date;
BEGIN
  PERFORM platform_assert_admin();
  RETURN jsonb_build_object(
    'settings', (SELECT jsonb_build_object('vat', commission_vat, 'dueDays', due_days) FROM platform_settings),
    'prices', (SELECT jsonb_object_agg(plan, price) FROM platform_plan_prices),
    'orgs', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', o.id, 'name', o.name, 'owner', o.owner_email,
        'status', CASE WHEN o.is_active THEN 'Active' ELSE 'Closed' END,
        'branches', (SELECT count(*) FROM branches br WHERE br.org_id = o.id),
        'staff', (SELECT count(*) FROM therapists t JOIN branches br ON br.id = t.branch_id WHERE br.org_id = o.id),
        'plan', pb.plan, 'yearly', COALESCE(pb.yearly, false), 'price', pb.price, 'next', pb.next_plan,
        'commissionVat', COALESCE(pb.commission_vat, (SELECT commission_vat FROM platform_settings)),
        'rules', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'of', r.applies_to, 'value', r.value,
                    'kind', CASE WHEN r.applies_to IS NULL THEN 'NPR' ELSE '%' END,
                    'from', to_char(r.from_month, 'YYYY-MM'), 'to', to_char(r.to_month, 'YYYY-MM')) ORDER BY r.from_month, r.created_at), '[]'::jsonb)
                  FROM platform_rates r WHERE r.org_id = o.id),
        'months', (SELECT jsonb_object_agg(to_char(m, 'YYYY-MM'), platform_month_sales(o.id, m::date))
                   FROM generate_series(v_month - interval '11 months', v_month, interval '1 month') m),
        'collected', (SELECT COALESCE(jsonb_agg(DISTINCT to_char(g, 'YYYY-MM')), '[]'::jsonb) FROM org_commission_collections c,
                      generate_series(date_trunc('month', c.period_start::timestamp), c.period_end::timestamp, interval '1 month') g WHERE c.org_id = o.id),
        'ledger', (SELECT COALESCE(jsonb_agg(jsonb_build_object('kind', l.kind, 'date', l.entry_date, 'what', l.what, 'amount', l.amount,
                    'due', l.due, 'month', to_char(l.month, 'YYYY-MM')) ORDER BY l.entry_date, l.created_at), '[]'::jsonb)
                  FROM platform_ledger l WHERE l.org_id = o.id)
      ) ORDER BY o.name), '[]'::jsonb)
      FROM organizations o LEFT JOIN platform_billing pb ON pb.org_id = o.id));
END $$;

-- Charges, payments and discounts are only ever added. p_lines = [{kind, what, amount}]
CREATE OR REPLACE FUNCTION public.platform_add_entries(p_org uuid, p_lines jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_today date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
BEGIN
  PERFORM platform_assert_admin();
  INSERT INTO platform_ledger (org_id, kind, entry_date, what, amount, due, created_by)
  SELECT p_org, x->>'kind', v_today, x->>'what', (x->>'amount')::numeric,
         CASE WHEN x->>'kind' = 'charge' THEN v_today + (SELECT due_days FROM platform_settings) END, auth.uid()
  FROM jsonb_array_elements(p_lines) x;
END $$;

-- The amount is worked out here, never taken from the browser. A month can be billed once, and only after it ends.
CREATE OR REPLACE FUNCTION public.platform_bill_commission(p_org uuid, p_month date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
  v_vat boolean; v_amount numeric;
BEGIN
  PERFORM platform_assert_admin();
  IF p_month >= date_trunc('month', v_today)::date THEN RAISE EXCEPTION 'That month is not over yet'; END IF;
  IF EXISTS (SELECT 1 FROM org_commission_collections c WHERE c.org_id = p_org AND c.period_start < p_month + interval '1 month' AND c.period_end >= p_month) THEN
    RAISE EXCEPTION 'Commission for that month was already collected';
  END IF;
  SELECT COALESCE((SELECT commission_vat FROM platform_billing WHERE org_id = p_org), commission_vat) INTO v_vat FROM platform_settings;
  v_amount := round(platform_month_commission(p_org, p_month) * CASE WHEN v_vat THEN 1.13 ELSE 1 END);
  IF v_amount <= 0 THEN RAISE EXCEPTION 'Nothing to bill for that month'; END IF;
  INSERT INTO platform_ledger (org_id, kind, entry_date, what, amount, due, month, created_by)
  VALUES (p_org, 'charge', v_today, 'Commission, ' || to_char(p_month, 'FMMonth') || CASE WHEN v_vat THEN ' (with 13% VAT)' ELSE '' END,
          v_amount, v_today + (SELECT due_days FROM platform_settings), p_month, auth.uid());
END $$;

CREATE OR REPLACE FUNCTION public.platform_set_rate(p_org uuid, p_name text, p_of text, p_value numeric, p_from date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM platform_assert_admin();
  IF p_from < date_trunc('month', now() AT TIME ZONE 'Asia/Kathmandu')::date THEN RAISE EXCEPTION 'A rate cannot start in a past month'; END IF;
  UPDATE platform_rates SET to_month = p_from WHERE org_id = p_org AND name = p_name AND from_month <= p_from AND (to_month IS NULL OR to_month > p_from);
  INSERT INTO platform_rates (org_id, name, applies_to, value, from_month) VALUES (p_org, p_name, p_of, p_value, p_from);
END $$;

-- Ends at the start of this month, so billed months never change.
CREATE OR REPLACE FUNCTION public.platform_end_rate(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM platform_assert_admin();
  UPDATE platform_rates SET to_month = GREATEST(from_month, date_trunc('month', now() AT TIME ZONE 'Asia/Kathmandu')::date) WHERE id = p_id AND to_month IS NULL;
END $$;

-- p_patch may hold any of: plan, yearly, price, next, commissionVat. A missing key is left as it is.
CREATE OR REPLACE FUNCTION public.platform_set_billing(p_org uuid, p_patch jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM platform_assert_admin();
  INSERT INTO platform_billing (org_id, commission_vat) SELECT p_org, commission_vat FROM platform_settings ON CONFLICT (org_id) DO NOTHING;
  UPDATE platform_billing SET
    plan           = CASE WHEN p_patch ? 'plan' THEN NULLIF(p_patch->>'plan', 'No plan') ELSE plan END,
    yearly         = COALESCE((p_patch->>'yearly')::boolean, yearly),
    price          = CASE WHEN p_patch ? 'price' THEN (p_patch->>'price')::numeric ELSE price END,
    next_plan      = CASE WHEN p_patch ? 'next' THEN p_patch->>'next' ELSE next_plan END,
    commission_vat = COALESCE((p_patch->>'commissionVat')::boolean, commission_vat)
  WHERE org_id = p_org;
END $$;

CREATE OR REPLACE FUNCTION public.platform_set_price(p_plan text, p_price numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM platform_assert_admin();
  UPDATE platform_plan_prices SET price = p_price WHERE plan = p_plan;
END $$;

CREATE OR REPLACE FUNCTION public.platform_save_settings(p_vat boolean, p_due_days int)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM platform_assert_admin();
  UPDATE platform_settings SET commission_vat = p_vat, due_days = p_due_days WHERE id;
END $$;

-- Internal helpers are not callable from the browser.
REVOKE ALL ON FUNCTION public.platform_month_sales(uuid, date), public.platform_month_commission(uuid, date), public.platform_assert_admin() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.platform_billing_data(), public.platform_add_entries(uuid, jsonb), public.platform_bill_commission(uuid, date),
  public.platform_set_rate(uuid, text, text, numeric, date), public.platform_end_rate(uuid), public.platform_set_billing(uuid, jsonb),
  public.platform_set_price(text, numeric), public.platform_save_settings(boolean, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_billing_data(), public.platform_add_entries(uuid, jsonb), public.platform_bill_commission(uuid, date),
  public.platform_set_rate(uuid, text, text, numeric, date), public.platform_end_rate(uuid), public.platform_set_billing(uuid, jsonb),
  public.platform_set_price(text, numeric), public.platform_save_settings(boolean, int) TO authenticated;

INSERT INTO public.schema_migrations (version, name)
VALUES ('529', 'platform-billing') ON CONFLICT (version) DO NOTHING;
