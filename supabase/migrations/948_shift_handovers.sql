-- 948 — HANDOVER.1: a note a coach leaves for the next people on at a studio.
--
-- WHY. A manager can brief a shift (shift_blocks.briefing, mig 629), but a coach
--   finishing had no way to tell the next one that a rower is down.
--
-- WHAT. shift_handovers: one row per note. It belongs to a studio and a time,
--   never to a shift, so removing a shift does not remove what somebody wrote.
--   It is open until sorted_at is set; the app shows an open one for 7 days, and
--   every row is deleted at 90 (src/lib/staff-notifications/purge.js, the
--   'purge-staff-notifications' arm: no new heartbeat row).
--
-- GRANTS. service_role only: read and written through /api/schedule/handovers.
-- ORDER. Apply BEFORE the HANDOVER.1 code deploys. Nothing is changed or deleted.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.shift_handovers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  body text NOT NULL
    CONSTRAINT shift_handovers_body_shape CHECK (char_length(body) <= 500 AND body ~ '[^[:space:]]'),
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at timestamptz,
  sorted_at timestamptz,
  sorted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS shift_handovers_open ON public.shift_handovers (location_id, created_at DESC) WHERE sorted_at IS NULL;
CREATE INDEX IF NOT EXISTS shift_handovers_location ON public.shift_handovers (location_id);
CREATE INDEX IF NOT EXISTS shift_handovers_author ON public.shift_handovers (author_id, location_id, created_at DESC);
CREATE INDEX IF NOT EXISTS shift_handovers_sorted_by ON public.shift_handovers (sorted_by);
CREATE INDEX IF NOT EXISTS shift_handovers_age ON public.shift_handovers (created_at);

ALTER TABLE public.shift_handovers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shift_handovers FROM anon, authenticated, PUBLIC;
GRANT ALL ON public.shift_handovers TO service_role;

COMMENT ON TABLE public.shift_handovers IS
  'HANDOVER.1 (mig 948): a note a staff member left for the next people on at a studio. Written and read only by src/lib/shift-handovers.js. Kept 90 days. Service role only.';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.table_privileges
             WHERE table_schema = 'public' AND table_name = 'shift_handovers'
               AND grantee IN ('anon', 'authenticated', 'PUBLIC')) THEN
    RAISE EXCEPTION 'mig 948: a client role holds a privilege on shift_handovers';
  END IF;
END $$;

COMMIT;
