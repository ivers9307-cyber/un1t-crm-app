-- 929 LOOK.1: which look the staff CRM is drawn in, per organisation and,
-- optionally, per person.
--
-- NOT APPLIED when this file was written. ORDER: apply it BEFORE the code
-- deploys. Either order is safe: the live code never reads the columns, and
-- the new code treats a missing or unreadable value as the classic look.
--
--   * organizations.staff_look text NOT NULL DEFAULT 'classic': every
--     organisation keeps today's look until a master changes it.
--   * profiles.staff_look text NULL: null follows the organisation.
--   * No row is changed beyond the column default.
--
-- GRANTS: none added. profiles has no client privilege at all, so the personal
-- column is service-role only. organizations is readable by its own staff and
-- writable only by a master (organizations_upd), which is the rule wanted here.
--
-- Forward-only and idempotent.

BEGIN;

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS staff_look text NOT NULL DEFAULT 'classic';
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS staff_look text;

ALTER TABLE public.organizations DROP CONSTRAINT IF EXISTS organizations_staff_look_check;
ALTER TABLE public.organizations
  ADD CONSTRAINT organizations_staff_look_check CHECK (staff_look IN ('classic', 'green'));
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_staff_look_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_staff_look_check CHECK (staff_look IS NULL OR staff_look IN ('classic', 'green'));

COMMENT ON COLUMN public.organizations.staff_look IS
  'LOOK.1 (mig 929): the look of the staff CRM for this organisation: classic or green. Read by AppShellServer through resolveLook().';
COMMENT ON COLUMN public.profiles.staff_look IS
  'LOOK.1 (mig 929): one person''s own look, overriding their organisation''s; null follows the organisation.';

DO $$
DECLARE
  v_role text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF has_column_privilege(v_role, 'public.profiles', 'staff_look', 'SELECT')
       OR has_column_privilege(v_role, 'public.profiles', 'staff_look', 'UPDATE') THEN
      RAISE EXCEPTION 'mig 929: role % holds a privilege on profiles.staff_look; nothing was applied', v_role;
    END IF;
  END LOOP;
  IF has_column_privilege('anon', 'public.organizations', 'staff_look', 'SELECT') THEN
    RAISE EXCEPTION 'mig 929: anon can read organizations.staff_look; nothing was applied';
  END IF;
END $$;

COMMIT;
