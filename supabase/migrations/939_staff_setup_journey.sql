-- 939 — ONBOARD.5: a new person's own setup: details, policies and a photo.
--
-- WHY. Opening a policy is logged (policy_views), but nothing records that
--   somebody agreed to it. Nothing uploads a staff photo either.
--
-- WHAT.
--   (1) staff_setups: when they confirmed their details, and when they had first
--       agreed to every policy (so a later version never locks them out again).
--       And where their photo stands: a person has to say it is a clear headshot
--       before their doors can be turned on. photo_at names the upload that was
--       looked at, so a photo swapped in meanwhile is not the one accepted.
--   (2) policy_agreements: who agreed to which version, when, and the exact words.
--   (3) The 'staff-photos' bucket. Public to read by its unguessable address, as
--       profiles.avatar_url already is to the staff app. Only the server writes:
--       no storage.objects policy admits it.
--
-- GRANTS. service_role only.
-- ORDER. Apply BEFORE the ONBOARD.5 code deploys.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.staff_setups
  ADD COLUMN IF NOT EXISTS details_at timestamptz,
  ADD COLUMN IF NOT EXISTS policies_agreed_at timestamptz,
  ADD COLUMN IF NOT EXISTS photo_state text
    CONSTRAINT staff_setups_photo_state_check CHECK (photo_state IN ('waiting', 'ok', 'again')),
  ADD COLUMN IF NOT EXISTS photo_at timestamptz,
  ADD COLUMN IF NOT EXISTS photo_checked_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS staff_setups_photo_checked_by ON public.staff_setups (photo_checked_by);

CREATE TABLE IF NOT EXISTS public.policy_agreements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  policy_version_id uuid NOT NULL REFERENCES public.policy_versions(id) ON DELETE RESTRICT,
  statement text NOT NULL,
  agreed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT policy_agreements_once UNIQUE (profile_id, policy_version_id)
);
CREATE INDEX IF NOT EXISTS policy_agreements_version ON public.policy_agreements (policy_version_id);

ALTER TABLE public.policy_agreements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.policy_agreements FROM anon, authenticated, PUBLIC;
GRANT ALL ON public.policy_agreements TO service_role;

COMMENT ON TABLE public.policy_agreements IS
  'ONBOARD.5 (mig 939): a person agreed to one version of a policy, in the words shown to them. Written once, never changed, by POST /api/policies/[slug]/agree. Service role only.';

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('staff-photos', 'staff-photos', true, 1048576, ARRAY['image/jpeg'])
ON CONFLICT (id) DO UPDATE
  SET public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.table_privileges
             WHERE table_schema = 'public' AND table_name = 'policy_agreements'
               AND grantee IN ('anon', 'authenticated', 'PUBLIC')) THEN
    RAISE EXCEPTION 'mig 939: a client role holds a privilege on policy_agreements';
  END IF;
END $$;

COMMIT;
