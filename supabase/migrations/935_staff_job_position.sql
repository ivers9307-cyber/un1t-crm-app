-- 935 — ONBOARD.2: the job someone does at a studio.
--
-- WHY. A role is what a person may open; it is not what they are. Coaches and
-- cleaners are both 'staff', and a contract had its job title typed by hand.
--
-- WHAT.
--   (1) profile_locations.position: one of a fixed list
--       (src/lib/job-positions.js), or null for everyone here today. It decides
--       no access: the role and permissions on the same row do.
--   (2) restore_staff_at_studio() (mig 934) recreated, unchanged but for giving
--       the position back with the rest of the link.
--
-- GRANTS. profile_locations is granted by table, so the column is readable by
-- the sessions that already read the row: a job at a studio, on a row that
-- already says the role. The function stays service_role only.
-- ORDER. Apply BEFORE the ONBOARD.2 code deploys: the staff API names the column.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.profile_locations ADD COLUMN IF NOT EXISTS position text;
ALTER TABLE public.profile_locations DROP CONSTRAINT IF EXISTS profile_locations_position_check;
ALTER TABLE public.profile_locations ADD CONSTRAINT profile_locations_position_check
  CHECK (position IN ('coach', 'head_coach', 'reception', 'studio_manager', 'cleaner', 'owner'));
COMMENT ON COLUMN public.profile_locations.position IS
  'ONBOARD.2 (mig 935): the job they do at this studio (src/lib/job-positions.js). Null = not said. Never decides access.';

CREATE OR REPLACE FUNCTION public.restore_staff_at_studio(
  p_profile_id uuid, p_location_id uuid, p_actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO '' AS $fn$
DECLARE
  v_profile public.profiles;
  v_row     public.staff_studio_archive;
  v_link    public.profile_locations;
  v_linked  boolean;
  v_reactivated boolean;
  v_role    text;
BEGIN
  IF p_profile_id IS NULL OR p_location_id IS NULL OR p_actor_id IS NULL THEN
    RAISE EXCEPTION 'staff_bad_args: profile, studio and actor are all required';
  END IF;
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_profile_id FOR UPDATE;
  IF NOT FOUND OR v_profile.deleted_at IS NOT NULL OR v_profile.is_service_account THEN
    RAISE EXCEPTION 'staff_not_found: no such staff member';
  END IF;
  SELECT * INTO v_row FROM public.staff_studio_archive
   WHERE profile_id = p_profile_id AND location_id = p_location_id FOR UPDATE;
  SELECT * INTO v_link FROM public.profile_locations
   WHERE profile_id = p_profile_id AND location_id = p_location_id FOR UPDATE;
  v_linked := FOUND;
  v_reactivated := v_profile.active IS FALSE;

  IF v_row.profile_id IS NULL AND NOT v_linked THEN
    RAISE EXCEPTION 'staff_not_archived: they are not archived at this studio';
  END IF;

  -- Back at THIS studio only.
  IF v_reactivated THEN
    INSERT INTO public.staff_studio_archive (profile_id, location_id, role, link, archived_at, archived_by)
    SELECT pl.profile_id, pl.location_id, pl.role, to_jsonb(pl), now(), p_actor_id
      FROM public.profile_locations pl WHERE pl.profile_id = p_profile_id AND pl.location_id <> p_location_id
    ON CONFLICT (profile_id, location_id) DO UPDATE
      SET role = EXCLUDED.role, link = EXCLUDED.link, archived_at = EXCLUDED.archived_at, archived_by = EXCLUDED.archived_by;
    DELETE FROM public.profile_locations WHERE profile_id = p_profile_id AND location_id <> p_location_id;
  END IF;

  IF NOT v_linked THEN
    INSERT INTO public.profile_locations (profile_id, location_id, role)
    VALUES (p_profile_id, p_location_id, v_row.role) RETURNING * INTO v_link;
    v_link := jsonb_populate_record(v_link, v_row.link
      - ARRAY['id', 'profile_id', 'location_id', 'role', 'created_at', 'is_default', 'unifi_door_access', 'unifi_synced_at']);
    -- tests/migration-934-staff-studio-archive.test.js fails when profile_locations gains a column not named here or above.
    UPDATE public.profile_locations SET
      permissions = v_link.permissions, ac_device_ids = v_link.ac_device_ids, geofence_exempt = v_link.geofence_exempt,
      protect_face_id = v_link.protect_face_id, unifi_user_id = v_link.unifi_user_id, unifi_door_ids = v_link.unifi_door_ids,
      position = v_link.position
     WHERE id = v_link.id;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profile_locations WHERE profile_id = p_profile_id AND is_default) THEN
    UPDATE public.profile_locations SET is_default = true WHERE id = v_link.id;
  END IF;
  DELETE FROM public.staff_studio_archive WHERE profile_id = p_profile_id AND location_id = p_location_id;

  SELECT pl.role INTO v_role FROM public.profile_locations pl WHERE pl.profile_id = p_profile_id
   ORDER BY array_position(ARRAY['owner', 'manager', 'head_coach', 'reception', 'staff'], pl.role) LIMIT 1;
  UPDATE public.profiles
     SET active = true, updated_at = now(),
         role = CASE WHEN role = 'master' THEN role ELSE COALESCE(v_role, role) END
   WHERE id = p_profile_id;

  RETURN jsonb_build_object('reactivated', v_reactivated);
END;
$fn$;

REVOKE ALL ON FUNCTION public.restore_staff_at_studio(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_staff_at_studio(uuid, uuid, uuid) TO service_role;

COMMIT;
