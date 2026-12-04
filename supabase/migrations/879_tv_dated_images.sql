-- 879 — TVDATE.1: dated TV images and a short cast address.
--
-- 1. public.tv_displays.short_code: a 6-character address for the cast page
--    (typed on a TV remote, so no 0 O 1 I L). Alphabet, exactly:
--    ABCDEFGHJKMNPQRSTUVWXYZ23456789 (31 characters). The check constraint
--    class [A-HJKMNP-Z2-9] is the same set. It is an address, not a secret:
--    the long `token` stays the credential.
-- 2. public.tv_scheduled_content: one image or content item per TV per day.
--    Server-only like the other TV tables (mig 685): RLS on, no policy, no
--    client privilege. Every read and write is a service-role route.
--
-- Precedence (code, not SQL): today's row with overridden_at IS NULL beats
-- tv_content; the HYROX publish runner never stamps an override.
--
-- NOT APPLIED when written. Apply with Supabase MCP to iyvtbjjxdggiadzwwvdj
-- before the code deploys, then refresh supabase/schema/*.

BEGIN;

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Generator. Draws only from the alphabet above and loops (at most 100 draws)
-- until the code is not already on a TV. The unique constraint below settles a
-- concurrent race. Nobody calls it by name but the trigger function below, so
-- no role is granted EXECUTE. service_role holds no USAGE on schema private on
-- purpose (migs 721, 753, 838), so it is NOT a column default (a default runs
-- as the inserting role and would need that USAGE): a SECURITY DEFINER BEFORE
-- INSERT trigger fills the code instead, as the contact_studios triggers do.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.gen_tv_short_code() RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_code text;
  v_i int;
  v_try int := 0;
BEGIN
  LOOP
    v_try := v_try + 1;
    IF v_try > 100 THEN
      RAISE EXCEPTION 'private.gen_tv_short_code: no free code after 100 attempts';
    END IF;
    v_code := '';
    FOR v_i IN 1 .. 6 LOOP
      v_code := v_code || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
    END LOOP;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.tv_displays WHERE short_code = v_code);
  END LOOP;
  RETURN v_code;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.gen_tv_short_code() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.tv_displays_set_short_code() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.short_code IS NULL THEN
    NEW.short_code := private.gen_tv_short_code();
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.tv_displays_set_short_code() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- tv_displays.short_code: nullable, backfill row by row (each draw sees the
-- codes already handed out), then lock it down.
-- ---------------------------------------------------------------------------
ALTER TABLE public.tv_displays ADD COLUMN short_code text;

DO $$
DECLARE
  v_id uuid;
BEGIN
  FOR v_id IN SELECT id FROM public.tv_displays WHERE short_code IS NULL ORDER BY created_at, id LOOP
    UPDATE public.tv_displays SET short_code = private.gen_tv_short_code() WHERE id = v_id;
  END LOOP;
END $$;

ALTER TABLE public.tv_displays
  ALTER COLUMN short_code SET NOT NULL,
  ADD CONSTRAINT tv_displays_short_code_key UNIQUE (short_code),
  ADD CONSTRAINT tv_displays_short_code_format CHECK (short_code ~ '^[A-HJKMNP-Z2-9]{6}$');

-- A new TV gets its code here; a code supplied explicitly is left to the
-- UNIQUE and CHECK constraints to judge.
CREATE TRIGGER tv_displays_set_short_code
  BEFORE INSERT ON public.tv_displays
  FOR EACH ROW EXECUTE FUNCTION private.tv_displays_set_short_code();

-- ---------------------------------------------------------------------------
-- tv_scheduled_content. The unique (tv_display_id, show_on) is also the index
-- for "this TV, this day".
-- ---------------------------------------------------------------------------
CREATE TABLE public.tv_scheduled_content (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tv_display_id uuid NOT NULL REFERENCES public.tv_displays(id) ON DELETE CASCADE,
  show_on date NOT NULL,
  source_ref text NOT NULL,
  label text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  overridden_at timestamptz,
  CONSTRAINT tv_scheduled_content_tv_day_key UNIQUE (tv_display_id, show_on)
);

ALTER TABLE public.tv_scheduled_content ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.tv_scheduled_content FROM anon, authenticated, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tv_scheduled_content TO service_role;

-- ---------------------------------------------------------------------------
-- Self-check against the catalog. Any failure raises and the file rolls back.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_rel constant text := 'public.tv_scheduled_content';
  v_role text;
  v_priv text;
  v_n int;
  v_distinct int;
  v_bad int;
BEGIN
  -- 1. Every TV has a distinct, well-formed short_code.
  SELECT count(*), count(DISTINCT short_code), count(*) FILTER (WHERE short_code IS NULL OR short_code !~ '^[A-HJKMNP-Z2-9]{6}$')
    INTO v_n, v_distinct, v_bad FROM public.tv_displays;
  IF v_bad <> 0 OR v_n <> v_distinct THEN
    RAISE EXCEPTION 'mig 879: tv_displays short_code is not distinct and well-formed on every row (% rows, % distinct, % bad)', v_n, v_distinct, v_bad;
  END IF;

  -- 2. tv_scheduled_content: RLS on, no policy.
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = v_rel::regclass) THEN
    RAISE EXCEPTION 'mig 879: row level security is off on %', v_rel;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'tv_scheduled_content') THEN
    RAISE EXCEPTION 'mig 879: % should have no policy', v_rel;
  END IF;

  -- 3. No client privilege, table or column level; service_role keeps DML.
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'public'] LOOP
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'] LOOP
      IF has_table_privilege(v_role, v_rel, v_priv) THEN
        RAISE EXCEPTION 'mig 879: % holds % on %', v_role, v_priv, v_rel;
      END IF;
    END LOOP;
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'] LOOP
      IF has_any_column_privilege(v_role, v_rel, v_priv) THEN
        RAISE EXCEPTION 'mig 879: % holds column-level % on %', v_role, v_priv, v_rel;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
    IF NOT has_table_privilege('service_role', v_rel, v_priv) THEN
      RAISE EXCEPTION 'mig 879: service_role lost % on %', v_priv, v_rel;
    END IF;
  END LOOP;

  -- 4. authenticated and anon have nothing on tv_displays.short_code.
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'public'] LOOP
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'] LOOP
      IF has_column_privilege(v_role, 'public.tv_displays', 'short_code', v_priv) THEN
        RAISE EXCEPTION 'mig 879: % holds % on tv_displays.short_code', v_role, v_priv;
      END IF;
    END LOOP;
  END LOOP;

  -- 5. The code is filled by an enabled BEFORE INSERT row trigger whose
  --    function is a SECURITY DEFINER with a pinned search_path (the column has
  --    no default: a default would need USAGE on schema private).
  IF NOT EXISTS (
    SELECT 1
      FROM pg_trigger t
      JOIN pg_proc p ON p.oid = t.tgfoid
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE t.tgrelid = 'public.tv_displays'::regclass
       AND t.tgname = 'tv_displays_set_short_code'
       AND NOT t.tgisinternal
       AND t.tgenabled = 'O'
       AND (t.tgtype & 1) = 1      -- FOR EACH ROW
       AND (t.tgtype & 2) = 2      -- BEFORE
       AND (t.tgtype & 4) = 4      -- INSERT
       AND n.nspname = 'private' AND p.proname = 'tv_displays_set_short_code'
       AND p.prosecdef
       AND p.proconfig IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%')
  ) THEN
    RAISE EXCEPTION 'mig 879: tv_displays_set_short_code is not an enabled BEFORE INSERT row trigger on a SECURITY DEFINER function with a search_path';
  END IF;
  IF (SELECT column_default FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'tv_displays' AND column_name = 'short_code') IS NOT NULL THEN
    RAISE EXCEPTION 'mig 879: tv_displays.short_code must have no column default';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'public'] LOOP
    IF has_function_privilege(v_role, 'private.gen_tv_short_code()', 'EXECUTE')
       OR has_function_privilege(v_role, 'private.tv_displays_set_short_code()', 'EXECUTE') THEN
      RAISE EXCEPTION 'mig 879: % can execute a short_code function', v_role;
    END IF;
  END LOOP;

  RAISE NOTICE 'mig 879: short_code on every TV; tv_scheduled_content is server-only.';
END $$;

COMMIT;
