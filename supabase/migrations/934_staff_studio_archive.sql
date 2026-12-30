-- 934 — STAFFARCH.1: a person who leaves a studio is archived there.
--
-- WHY. Taking someone off a studio deleted their profile_locations row, so
-- nothing said they had ever worked there, and someone deactivated stayed in the
-- roster. A person can leave one studio and still work at another.
--
-- WHAT.
--   (1) staff_studio_archive: one row per person and studio they have left.
--       `role` and `link` are the profile_locations row as it stood, so a restore
--       gives the same role and permissions back. A profile_locations row is
--       ACCESS (some 70 readers treat it so), which is why "archived" is a row
--       somewhere else and never a flag on that table.
--   (2) archive_staff_at_studio(): in one transaction, takes them off that
--       studio's shifts that have NOT STARTED (the rule of mig 622/721), cancels
--       their open swaps there, writes the row and deletes the link. Leaving their
--       last studio also sets active=false. p_dry_run reads and changes nothing.
--       The CALLER revokes the UniFi doors first and bans the login after.
--   (3) restore_staff_at_studio(): the link back, doors off. Someone who was
--       inactive comes back at THIS studio only: any other link they still held
--       (a plain deactivation keeps them) moves to the archive.
--   (4) Any new link at a studio clears that studio's archive row (a trigger), so
--       giving someone the studio back on the staff form leaves no stale row.
--   (5) A permanent delete strips personal details, and `link` holds door and
--       camera ids: a trigger clears a tombstone's rows here.
--
-- GRANTS. service_role only.
-- ORDER. Apply BEFORE the STAFFARCH.1 code deploys.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.staff_studio_archive (
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  role text NOT NULL,
  link jsonb NOT NULL DEFAULT '{}'::jsonb,
  archived_at timestamptz NOT NULL DEFAULT now(),
  archived_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  PRIMARY KEY (profile_id, location_id)
);
CREATE INDEX IF NOT EXISTS staff_studio_archive_location ON public.staff_studio_archive (location_id, archived_at DESC);
CREATE INDEX IF NOT EXISTS staff_studio_archive_archived_by ON public.staff_studio_archive (archived_by);

ALTER TABLE public.staff_studio_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_studio_archive FROM anon, authenticated, PUBLIC;
GRANT ALL ON public.staff_studio_archive TO service_role;

COMMENT ON TABLE public.staff_studio_archive IS
  'STAFFARCH.1 (mig 934): a person who no longer works at a studio, with the profile_locations row they held. Written by archive_staff_at_studio, restore_staff_at_studio and recordStudioDeparture (src/lib/staff-archive.js). Service role only.';

CREATE OR REPLACE FUNCTION public.archive_staff_at_studio(
  p_profile_id uuid, p_location_id uuid, p_actor_id uuid,
  p_now timestamptz DEFAULT now(), p_dry_run boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO '' AS $fn$
DECLARE
  v_profile public.profiles;
  v_link    public.profile_locations;
  v_wall    timestamp;
  v_remove  uuid[];
  v_shifts  jsonb;
  v_swaps   integer := 0;
  v_last    boolean;
  v_role    text;
  v_note    constant text := 'Cancelled automatically: staff member archived at this studio';
BEGIN
  IF p_profile_id IS NULL OR p_location_id IS NULL OR p_actor_id IS NULL OR p_now IS NULL THEN
    RAISE EXCEPTION 'staff_bad_args: profile, studio, actor and now are all required';
  END IF;
  IF p_profile_id = p_actor_id THEN
    RAISE EXCEPTION 'staff_self_archive: you cannot archive yourself';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = p_profile_id FOR UPDATE;
  IF NOT FOUND OR v_profile.deleted_at IS NOT NULL OR v_profile.is_service_account THEN
    RAISE EXCEPTION 'staff_not_found: no such staff member';
  END IF;
  SELECT * INTO v_link FROM public.profile_locations
   WHERE profile_id = p_profile_id AND location_id = p_location_id FOR UPDATE;
  IF NOT FOUND THEN
    -- Safe to call again (a double click, a retry after no answer came back).
    IF EXISTS (SELECT 1 FROM public.staff_studio_archive
                WHERE profile_id = p_profile_id AND location_id = p_location_id) THEN
      RETURN jsonb_build_object('already_archived', true, 'dry_run', p_dry_run, 'last_studio', NOT v_profile.active,
                                'removed_shifts', '[]'::jsonb, 'cancelled_swaps', 0);
    END IF;
    RAISE EXCEPTION 'staff_not_at_studio: they do not work at this studio';
  END IF;

  v_last := NOT EXISTS (SELECT 1 FROM public.profile_locations
                         WHERE profile_id = p_profile_id AND location_id <> p_location_id);
  -- A master or an organisation admin reaches the studio without a link, so
  -- archiving one there would look done and change nothing. Leaving the last
  -- studio closes the account, so that is allowed.
  IF NOT v_last AND (v_profile.role = 'master' OR EXISTS (
    SELECT 1 FROM public.profile_organizations po
      JOIN public.locations l ON l.organization_id = po.organization_id
     WHERE po.profile_id = p_profile_id AND l.id = p_location_id)) THEN
    RAISE EXCEPTION 'staff_reaches_all: remove their master or organisation admin access first';
  END IF;

  -- Not started on the studio's own clock, and not already arrived for (mig 622).
  SELECT p_now AT TIME ZONE COALESCE(l.timezone, 'Europe/Dublin') INTO v_wall
    FROM public.locations l WHERE l.id = p_location_id;
  SELECT COALESCE(array_agg(a.id), ARRAY[]::uuid[]) INTO v_remove
    FROM public.shift_assignments a
    JOIN public.shift_blocks b ON b.id = a.block_id
   WHERE a.profile_id = p_profile_id
     AND b.location_id = p_location_id
     AND (b.block_date > v_wall::date
          OR (b.block_date = v_wall::date AND COALESCE(a.start_time_override, b.start_time) > v_wall::time))
     AND a.arrived_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.staff_attendance_events e WHERE e.matched_assignment_id = a.id);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'block_id', b.id, 'block_date', b.block_date,
           'start_time', COALESCE(a.start_time_override, b.start_time),
           'end_time', COALESCE(a.end_time_override, b.end_time),
           'template_name', t.name, 'roster_status', r.status)
           ORDER BY b.block_date, COALESCE(a.start_time_override, b.start_time), a.id), '[]'::jsonb)
    INTO v_shifts
    FROM public.shift_assignments a
    JOIN public.shift_blocks b ON b.id = a.block_id
    LEFT JOIN public.rosters r ON r.id = b.roster_id
    LEFT JOIN public.shift_templates t ON t.id = b.template_id
   WHERE a.id = ANY (v_remove) AND a.status IS DISTINCT FROM 'cancelled';

  IF p_dry_run THEN
    RETURN jsonb_build_object('already_archived', false, 'dry_run', true, 'last_studio', v_last,
                              'removed_shifts', v_shifts, 'cancelled_swaps', 0);
  END IF;

  -- notified_at is stamped: they no longer work here, so a re-publish must not
  -- push them about shifts they are not on.
  INSERT INTO public.roster_change_log (location_id, block_id, block_date, actor_id, coach_id, action, details, notified_at)
  SELECT p_location_id, (x->>'block_id')::uuid, (x->>'block_date')::date,
         p_actor_id, p_profile_id, 'unassigned', jsonb_build_object('reason', 'staff_archived'), now()
    FROM jsonb_array_elements(v_shifts) AS x
   WHERE x->>'roster_status' = 'published';

  DELETE FROM public.shift_assignments a WHERE a.id = ANY (v_remove) AND a.profile_id = p_profile_id;

  UPDATE public.shift_swap_requests
     SET status = 'cancelled', reviewed_by = p_actor_id, reviewed_at = now(), updated_at = now(),
         review_note = CASE WHEN COALESCE(review_note, '') = '' THEN v_note ELSE review_note || ' · ' || v_note END
   WHERE status IN ('pending', 'awaiting_approval') AND location_id = p_location_id
     AND (requester_id = p_profile_id OR target_id = p_profile_id);
  GET DIAGNOSTICS v_swaps = ROW_COUNT;

  INSERT INTO public.staff_studio_archive (profile_id, location_id, role, link, archived_at, archived_by)
  VALUES (p_profile_id, p_location_id, v_link.role, to_jsonb(v_link), now(), p_actor_id)
  ON CONFLICT (profile_id, location_id) DO UPDATE
    SET role = EXCLUDED.role, link = EXCLUDED.link, archived_at = EXCLUDED.archived_at, archived_by = EXCLUDED.archived_by;
  DELETE FROM public.profile_locations WHERE id = v_link.id;

  IF v_last THEN
    -- profiles.role stays as it was, as a plain deactivation leaves it. Mig 080
    -- refuses the last active master here and everything above rolls back.
    UPDATE public.profiles SET active = false, unifi_door_access = false, updated_at = now() WHERE id = p_profile_id;
  ELSE
    IF v_link.is_default THEN
      UPDATE public.profile_locations SET is_default = true
       WHERE id = (SELECT id FROM public.profile_locations WHERE profile_id = p_profile_id ORDER BY created_at, id LIMIT 1);
    END IF;
    SELECT pl.role INTO v_role FROM public.profile_locations pl WHERE pl.profile_id = p_profile_id
     ORDER BY array_position(ARRAY['owner', 'manager', 'head_coach', 'reception', 'staff'], pl.role) LIMIT 1;
    UPDATE public.profiles
       SET role = CASE WHEN role = 'master' THEN role ELSE COALESCE(v_role, role) END,
           unifi_door_access = EXISTS (SELECT 1 FROM public.profile_locations WHERE profile_id = p_profile_id AND unifi_door_access),
           updated_at = now()
     WHERE id = p_profile_id;
  END IF;

  RETURN jsonb_build_object('already_archived', false, 'dry_run', false, 'last_studio', v_last,
                            'removed_shifts', v_shifts, 'cancelled_swaps', v_swaps);
END;
$fn$;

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
    -- tests/migration-934 fails when profile_locations gains a column not named here or above.
    UPDATE public.profile_locations SET
      permissions = v_link.permissions, ac_device_ids = v_link.ac_device_ids, geofence_exempt = v_link.geofence_exempt,
      protect_face_id = v_link.protect_face_id, unifi_user_id = v_link.unifi_user_id, unifi_door_ids = v_link.unifi_door_ids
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

CREATE OR REPLACE FUNCTION private.clear_archive_of_tombstone() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $fn$
BEGIN
  DELETE FROM public.staff_studio_archive WHERE profile_id = NEW.id;
  RETURN NULL;
END;
$fn$;
DROP TRIGGER IF EXISTS clear_archive_of_tombstone ON public.profiles;
CREATE TRIGGER clear_archive_of_tombstone AFTER UPDATE OF deleted_at ON public.profiles
  FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  EXECUTE FUNCTION private.clear_archive_of_tombstone();

CREATE OR REPLACE FUNCTION private.clear_archive_on_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $fn$
BEGIN
  DELETE FROM public.staff_studio_archive WHERE profile_id = NEW.profile_id AND location_id = NEW.location_id;
  RETURN NULL;
END;
$fn$;
DROP TRIGGER IF EXISTS clear_archive_on_link ON public.profile_locations;
CREATE TRIGGER clear_archive_on_link AFTER INSERT ON public.profile_locations
  FOR EACH ROW EXECUTE FUNCTION private.clear_archive_on_link();

REVOKE ALL ON FUNCTION public.archive_staff_at_studio(uuid, uuid, uuid, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.restore_staff_at_studio(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.clear_archive_on_link() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.clear_archive_of_tombstone() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.archive_staff_at_studio(uuid, uuid, uuid, timestamptz, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.restore_staff_at_studio(uuid, uuid, uuid) TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.table_privileges
             WHERE table_schema = 'public' AND table_name = 'staff_studio_archive'
               AND grantee IN ('anon', 'authenticated', 'PUBLIC')) THEN
    RAISE EXCEPTION 'mig 934: a client role holds a privilege on staff_studio_archive';
  END IF;
END $$;

COMMIT;
