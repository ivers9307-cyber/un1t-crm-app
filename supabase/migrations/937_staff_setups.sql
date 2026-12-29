-- 937 — ONBOARD.3: who is being set up, and what became of their welcome email.
--
-- WHY. Supabase sent the invitation and nothing recorded it, so a bounced one
-- looked the same as someone who had not got round to it.
--
-- WHAT.
--   (1) staff_setups: one row per person added since this shipped. Only the
--       welcome email is stored. Everything else on the Setup list (signed in,
--       contract, doors) is read from where it already lives.
--       No email address and no bounce text: a bounce message quotes the address.
--   (2) A permanent delete clears the person's row (a trigger, as mig 934).
--
-- GRANTS. service_role only.
-- ORDER. Apply BEFORE the ONBOARD.3 code deploys.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.staff_setups (
  profile_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  location_id uuid REFERENCES public.locations(id) ON DELETE SET NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  welcome_status text NOT NULL DEFAULT 'sending'
    CONSTRAINT staff_setups_welcome_status_check CHECK (welcome_status IN ('sending', 'not_sent', 'sent', 'delivered', 'bounced')),
  welcome_message_id text,
  welcome_at timestamptz
);
CREATE INDEX IF NOT EXISTS staff_setups_location ON public.staff_setups (location_id);

ALTER TABLE public.staff_setups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_setups FROM anon, authenticated, PUBLIC;
GRANT ALL ON public.staff_setups TO service_role;

COMMENT ON TABLE public.staff_setups IS
  'ONBOARD.3 (mig 937): a person being set up as staff, and the state of their latest welcome email. location_id is the studio the email names. Written by src/lib/staff-welcome.js. Service role only.';

CREATE OR REPLACE FUNCTION private.clear_setup_of_tombstone() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $fn$
BEGIN
  DELETE FROM public.staff_setups WHERE profile_id = NEW.id;
  RETURN NULL;
END;
$fn$;
DROP TRIGGER IF EXISTS clear_setup_of_tombstone ON public.profiles;
CREATE TRIGGER clear_setup_of_tombstone AFTER UPDATE OF deleted_at ON public.profiles
  FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  EXECUTE FUNCTION private.clear_setup_of_tombstone();
REVOKE ALL ON FUNCTION private.clear_setup_of_tombstone() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.table_privileges
             WHERE table_schema = 'public' AND table_name = 'staff_setups'
               AND grantee IN ('anon', 'authenticated', 'PUBLIC')) THEN
    RAISE EXCEPTION 'mig 937: a client role holds a privilege on staff_setups';
  END IF;
END $$;

COMMIT;
