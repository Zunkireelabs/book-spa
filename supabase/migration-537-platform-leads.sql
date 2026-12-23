-- Migration 537: platform admin "New leads", the businesses that filled a website form (Free trial, Book a demo).
-- RLS on with no policies: reads and stage/note changes go through platform-admin RPCs, new leads through
-- website_lead_submit() (service role only; called by the website-lead edge function).
-- Number 537 is not yet claimed in Plane: claim it and check open PRs before merging. Idempotent. Needs 529.
-- Applied: stage <pending> / prod <pending>.
-- Reversible: DROP FUNCTION platform_leads_list, platform_lead_update, website_lead_submit; DROP TABLE platform_leads.

BEGIN;

CREATE TABLE IF NOT EXISTS public.platform_leads (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  form          text NOT NULL CHECK (form IN ('trial', 'demo')),
  full_name     text NOT NULL CHECK (length(full_name) BETWEEN 1 AND 120),
  business_name text NOT NULL CHECK (length(business_name) BETWEEN 1 AND 160),
  email         text CHECK (length(email) <= 254),
  phone         text CHECK (length(phone) <= 40),
  answers       jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(answers) = 'object' AND length(answers::text) <= 8000),
  stage         text NOT NULL DEFAULT 'New' CHECK (stage IN ('New', 'Contacted', 'Demo', 'Won', 'Lost')),
  notes         text[] NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS platform_leads_created_idx ON public.platform_leads (created_at DESC);
ALTER TABLE public.platform_leads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_leads FROM PUBLIC, anon, authenticated;

-- shortcut: newest 500, filtered in the browser; page in SQL when leads pass that.
CREATE OR REPLACE FUNCTION public.platform_leads_list()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM platform_assert_admin();
  RETURN (SELECT COALESCE(jsonb_agg(to_jsonb(l) ORDER BY l.created_at DESC), '[]'::jsonb)
          FROM (SELECT * FROM platform_leads ORDER BY created_at DESC LIMIT 500) l);
END $$;

CREATE OR REPLACE FUNCTION public.platform_lead_update(p_id uuid, p_stage text DEFAULT NULL, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM platform_assert_admin();
  UPDATE platform_leads SET
    stage = COALESCE(p_stage, stage),
    notes = CASE WHEN btrim(COALESCE(p_note, '')) = '' THEN notes ELSE array_prepend(left(btrim(p_note), 2000), notes) END
  WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
END $$;

-- p_body is the same JSON the website already sends: {full_name, email, phone, custom_fields{...}}.
-- The trial form posts twice (before and after verification), so a repeat within a day adds its answers to the same lead.
CREATE OR REPLACE FUNCTION public.website_lead_submit(p_form text, p_body jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name  text := left(btrim(COALESCE(p_body->>'full_name', '')), 120);
  v_biz   text := left(btrim(COALESCE(p_body#>>'{custom_fields,business_name}', '')), 160);
  v_email text := NULLIF(lower(left(btrim(COALESCE(p_body->>'email', '')), 254)), '');
  v_phone text := NULLIF(left(btrim(COALESCE(p_body->>'phone', '')), 40), '');
  v_more  jsonb;
  v_id uuid;
BEGIN
  -- Public input: keep only the forms' own questions, as short text. Anything else is dropped.
  SELECT COALESCE(jsonb_object_agg(key, left(value #>> '{}', 2000)), '{}'::jsonb) INTO v_more
  FROM jsonb_each(CASE WHEN jsonb_typeof(p_body->'custom_fields') = 'object' THEN p_body->'custom_fields' ELSE '{}'::jsonb END)
  WHERE jsonb_typeof(value) = 'string'
    AND key = ANY (ARRAY['lead_stage', 'business_type', 'branches', 'number_of_branches', 'see_first', 'code_via', 'team_size',
                         'current_tools', 'sells_retail', 'country', 'referral_source', 'challenge']);
  SELECT id INTO v_id FROM platform_leads
  WHERE form = p_form AND lower(business_name) = lower(v_biz) AND created_at > now() - interval '1 day'
    AND (email = v_email OR phone = v_phone)
  ORDER BY created_at DESC LIMIT 1;
  IF v_id IS NULL THEN
    -- shortcut: one global cap against floods, so a flood also turns real visitors away for the hour (EdgeX still gets
    -- them). Add a per-visitor limit if that ever happens.
    IF (SELECT count(*) FROM platform_leads WHERE created_at > now() - interval '1 hour') >= 60 THEN RAISE EXCEPTION 'BUSY'; END IF;
    INSERT INTO platform_leads (form, full_name, business_name, email, phone, answers)
    VALUES (p_form, v_name, v_biz, v_email, v_phone, v_more) RETURNING id INTO v_id;
  ELSE
    UPDATE platform_leads SET answers = v_more || answers, email = COALESCE(email, v_email), phone = COALESCE(phone, v_phone) WHERE id = v_id;
  END IF;
  RETURN v_id;
END $$;

REVOKE ALL ON FUNCTION public.platform_leads_list(), public.platform_lead_update(uuid, text, text), public.website_lead_submit(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_leads_list(), public.platform_lead_update(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.website_lead_submit(text, jsonb) TO service_role;

INSERT INTO public.schema_migrations (version, name)
VALUES ('537', 'platform-leads') ON CONFLICT (version) DO NOTHING;
NOTIFY pgrst, 'reload schema';

COMMIT;
