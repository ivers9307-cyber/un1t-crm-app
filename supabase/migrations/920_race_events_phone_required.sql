-- 920 EVENTFORM.1 — whether an event's signup form requires a phone number.
--
-- NOT APPLIED when this file was written. ORDER: apply it BEFORE the code
-- deploys: the public event read (/api/public/events/[slug]), the register
-- route, both event editors and the duplicate copy select this column by
-- name, so each of them fails on a database without it. Applying it early is
-- safe: the code already live never reads the column and goes on requiring a
-- phone on every event. Refresh the schema snapshot files after it is applied.
--
-- ===========================================================================
-- WHY
-- ===========================================================================
-- Every event signup required a phone number (the register route's schema and
-- the form both refused without one). A phone is one more field between a
-- buyer and a ticket, and many events never use it. The owner's decision:
--   * a NEW event asks for a phone but does not require it;
--   * every event that exists today goes on requiring one, unchanged;
--   * staff and hosts can switch it either way, per event.
--
-- ===========================================================================
-- WHAT
-- ===========================================================================
--   * public.race_events.phone_required boolean NOT NULL.
--   * It is added with DEFAULT true, so every existing row is written TRUE,
--     and the default is then changed to FALSE, so a row inserted from now on
--     that does not name the column is FALSE. Both in this one transaction:
--     ALTER TABLE holds its lock to the commit, so no row can be inserted
--     between the two statements.
--   * A copy of an event (src/lib/event-duplicate.js) names the column and so
--     keeps its source's setting.
--   * No backfill beyond the ADD COLUMN default; no row is updated.
--
-- ===========================================================================
-- GRANTS
-- ===========================================================================
--   * none. race_events has no client privilege and no client policy (mig
--     682): the column is read and written by service-role routes alone. The
--     public page gets the one boolean through /api/public/events/[slug].
--     The self-check below fails the migration if a client role holds a
--     privilege on it.
--
-- Forward-only and idempotent: a second run adds nothing, leaves every row as
-- it is (an event switched to optional since the first run stays optional)
-- and passes its self-check.

BEGIN;

-- PRE-state, kept for the self-check: did the column exist, and how many
-- events did not require a phone. Transaction-local settings, so nothing is
-- left behind.
DO $$
DECLARE
  v_existed boolean;
  v_optional bigint := 0;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'race_events'
      AND column_name = 'phone_required'
  ) INTO v_existed;
  IF v_existed THEN
    EXECUTE 'SELECT count(*) FROM public.race_events WHERE NOT phone_required' INTO v_optional;
  END IF;
  PERFORM set_config('mig920.optional_before', v_optional::text, true);
END $$;

ALTER TABLE public.race_events
  ADD COLUMN IF NOT EXISTS phone_required boolean NOT NULL DEFAULT true;

ALTER TABLE public.race_events
  ALTER COLUMN phone_required SET DEFAULT false;

COMMENT ON COLUMN public.race_events.phone_required IS
  'Whether the public signup form and the register route require a phone number for this event. TRUE on every event that existed before migration 920; FALSE by default for an event created after it (the form still asks, marked optional). Set per event by staff (RaceEventForm) and hosts (HostEventForm). A phone that is given is validated the same either way. Migration 920.';

-- Self-check (POST-state): the column is a NOT NULL boolean whose default is
-- false, no event was switched to optional by this run, and no client role
-- can read or write the column.
DO $$
DECLARE
  v_role text;
  v_default text;
  v_before bigint := current_setting('mig920.optional_before')::bigint;
  v_after bigint;
BEGIN
  SELECT column_default INTO v_default
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'race_events'
    AND column_name = 'phone_required'
    AND data_type = 'boolean' AND is_nullable = 'NO';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'mig 920: race_events.phone_required missing or not a NOT NULL boolean; nothing was applied';
  END IF;
  IF v_default IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'mig 920: race_events.phone_required default is %, expected false; nothing was applied', coalesce(v_default, 'none');
  END IF;
  SELECT count(*) INTO v_after FROM public.race_events WHERE NOT phone_required;
  IF v_after <> v_before THEN
    RAISE EXCEPTION 'mig 920: % event(s) do not require a phone after the migration, % before; an existing event was changed; nothing was applied', v_after, v_before;
  END IF;
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF has_column_privilege(v_role, 'public.race_events', 'phone_required', 'SELECT')
       OR has_column_privilege(v_role, 'public.race_events', 'phone_required', 'UPDATE')
       OR has_column_privilege(v_role, 'public.race_events', 'phone_required', 'INSERT') THEN
      RAISE EXCEPTION 'mig 920: role % holds a privilege on race_events.phone_required; nothing was applied', v_role;
    END IF;
  END LOOP;
  RAISE NOTICE 'mig 920: race_events.phone_required added; % existing event(s) not requiring a phone (unchanged); default false; service role only.', v_after;
END $$;

COMMIT;
