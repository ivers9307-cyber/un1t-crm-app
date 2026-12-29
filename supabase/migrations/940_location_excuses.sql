-- 940 — ONBOARD.7: using the staff app without location, and clocking in by hand.
--
-- WHY. The app needed location set to Always and offered no way out in the app
--   itself. The handbook promises one ("tell your manager. You will be exempted").
--   And nothing let a person record their own arrival: only a phone's location
--   or a manager could.
--
-- WHAT.
--   (1) location_excuses: one row per ask, per studio. While it is 'waiting' the
--       app is open and the phone is not asked for location. 'excused' also sets
--       profile_locations.geofence_exempt, which stays the lasting answer;
--       'closed' means they agreed to use location after all.
--       `note` is the person's own words, which can be about their health: it is
--       cleared when the ask is answered.
--       A person who leaves a studio takes their asks there with them (the
--       foreign key to profile_locations).
--   (2) 'self' as an arrival source: they pressed "I'm here". Kept apart from
--       'manual' (a manager typed it) so the attendance report can say which.
--
-- GRANTS. service_role only.
-- ORDER. Apply BEFORE the ONBOARD.7 code deploys. Nothing is deleted.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.location_excuses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL,
  location_id uuid NOT NULL,
  note text CONSTRAINT location_excuses_note_length CHECK (char_length(note) <= 500),
  status text NOT NULL DEFAULT 'waiting'
    CONSTRAINT location_excuses_status_check CHECK (status IN ('waiting', 'excused', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  CONSTRAINT location_excuses_at_their_studio FOREIGN KEY (profile_id, location_id)
    REFERENCES public.profile_locations (profile_id, location_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS location_excuses_one_waiting
  ON public.location_excuses (profile_id, location_id) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS location_excuses_person ON public.location_excuses (profile_id, location_id);
CREATE INDEX IF NOT EXISTS location_excuses_waiting_at ON public.location_excuses (location_id) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS location_excuses_decided_by ON public.location_excuses (decided_by);

ALTER TABLE public.location_excuses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.location_excuses FROM anon, authenticated, PUBLIC;
GRANT ALL ON public.location_excuses TO service_role;

COMMENT ON TABLE public.location_excuses IS
  'ONBOARD.7 (mig 940): a staff member asked to use the app without location at one studio. Written by src/lib/location-excuses.js. The lasting answer is profile_locations.geofence_exempt. Service role only.';

ALTER TABLE public.staff_attendance_events DROP CONSTRAINT IF EXISTS staff_attendance_events_source_check;
ALTER TABLE public.staff_attendance_events ADD CONSTRAINT staff_attendance_events_source_check
  CHECK (source IN ('unifi_access', 'protect', 'manual', 'geofence', 'self'));

ALTER TABLE public.shift_assignments DROP CONSTRAINT IF EXISTS shift_assignments_arrival_source_check;
ALTER TABLE public.shift_assignments ADD CONSTRAINT shift_assignments_arrival_source_check
  CHECK (arrival_source IS NULL OR arrival_source IN ('geofence', 'manual', 'self'));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.table_privileges
             WHERE table_schema = 'public' AND table_name = 'location_excuses'
               AND grantee IN ('anon', 'authenticated', 'PUBLIC')) THEN
    RAISE EXCEPTION 'mig 940: a client role holds a privilege on location_excuses';
  END IF;
END $$;

COMMIT;
