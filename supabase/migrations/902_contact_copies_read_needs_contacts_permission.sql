-- 902 — a signed-in staff session reads import batches, their rows, class
-- bookings and Glofox invoices directly only at studios where it holds the
-- Contacts permission: the rule contacts_select has had since mig 690.
--
-- NOT APPLIED when this file was written. Forward-only and idempotent.
-- Behaviour is proven ahead of apply by tests/role-access.test.js, which
-- replays this file until supabase/schema/access.json holds it.
--
-- ===========================================================================
-- THE RULE
-- ===========================================================================
-- Since mig 690 only staff holding Contacts (web or phone) at a studio read
-- that studio's contacts directly; a screen that needs contact data for
-- anyone else goes through a route. Four tables hold their own copies of the
-- same people's details and still admitted any active member of the studio:
--   contact_imports        payload: the queued file while a batch is waiting
--   contact_import_rows    raw_row and before_snapshot: each imported row and
--                          the contact's earlier values
--   class_bookings         member_name and raw: the booking as the platform
--                          sent it
--   glofox_invoices        raw_payload: the invoice as Glofox sent it
-- (the route that shows an import batch asks for a manager role at its
-- studio, so the direct read was wider than the screen as well).
--
-- ===========================================================================
-- THE FIX
-- ===========================================================================
-- Each table's one SELECT policy keeps its name, command, roles and its
-- present test, and gains the Contacts test of contacts_select:
--   location_id = ANY ((SELECT private.auth_contact_read_location_ids())::uuid[])
-- the InitPlan form (once per statement; the ::uuid[] cast is load-bearing).
-- ALTER POLICY ... USING changes nothing else. Because the old test stays,
-- NOBODY READS MORE than before: a session reads a row only if it read it
-- before AND holds Contacts at the row's studio (for an import row, the
-- batch's studio). Who changes: staff whose Contacts permission is off for
-- both web and phone at a studio (by override or by role template) no longer
-- read these four tables there, and nobody, a master included, reads them
-- directly at a studio whose Contacts switch is off (mig 690's tier 1).
--
-- LOCKS: ALTER POLICY takes ACCESS EXCLUSIVE on each table for an instant;
-- class_bookings is written by the booking syncs. lock_timeout 5s, so a busy
-- table fails this file rather than queueing every read behind it: re-run.
--
-- GRANT DECISION: none. No privilege changes. No client session writes any of
-- the four (they have no write policy), before or after.
--
-- CONSUMERS CHECKED (source only, nothing live): no file under src/ that runs
-- in a browser, nothing in mobile/ (or its git history), and nothing in
-- champ-app, champ-bridge, un1t-platform or un1t-sentinel reads any of the
-- four with a session client. The shared readers (shared/studio-kpis.js
-- fetchFloor, shared/dashboard-data.js fetchRevenueMTD and
-- fetchArrearsSummary) are called only from server code with the service
-- role, and champ-app's class_bookings read is service-role too. No policy
-- outside these four tables, no client-callable function and no view a client
-- holds reads any of the four as the caller (the import rows' policy reads
-- its batch, and both change here). BEFORE APPLYING, confirm it live: no
-- request by the authenticated role to the four tables in the edge logs.
--
-- AFTER APPLYING: run the security advisor; refresh supabase/schema/access.json
-- and the snapshot; run tests/role-access.test.js.
--
-- ROLLBACK: ALTER POLICY each of the four back to its USING text in
-- migs 095 (the two import tables), 288 (class_bookings) and 626
-- (glofox_invoices_select).
-- ===========================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

-- Pre-check: the Contacts resolver exists, and each table has exactly one
-- policy that can admit a read, the one this file alters. A second permissive
-- policy would keep the old read open beside the new one.
DO $$
DECLARE
  r record;
  v_found text;
BEGIN
  IF to_regprocedure('private.auth_contact_read_location_ids()') IS NULL THEN
    RAISE EXCEPTION 'mig 902: private.auth_contact_read_location_ids() is missing (mig 690)';
  END IF;
  FOR r IN SELECT * FROM (VALUES
      ('contact_imports', 'Members can view contact imports at their location'),
      ('contact_import_rows', 'Members can view contact import rows for accessible batches'),
      ('class_bookings', 'class_bookings_location_read'),
      ('glofox_invoices', 'glofox_invoices_select')) v(tbl, pol) LOOP
    SELECT string_agg(policyname || ' ' || cmd, ', ' ORDER BY policyname) INTO v_found
      FROM pg_policies
     WHERE schemaname = 'public' AND tablename = r.tbl AND cmd IN ('SELECT', 'ALL') AND permissive = 'PERMISSIVE';
    IF v_found IS DISTINCT FROM r.pol || ' SELECT' THEN
      RAISE EXCEPTION 'mig 902: public.% should have exactly one read policy, "%"; found: %', r.tbl, r.pol, coalesce(v_found, 'none');
    END IF;
  END LOOP;
END $$;

ALTER POLICY "Members can view contact imports at their location" ON public.contact_imports
  USING (
    (private.auth_is_master() OR private.auth_is_in_location(location_id))
    AND location_id = ANY ((SELECT private.auth_contact_read_location_ids())::uuid[])
  );

-- The batch's studio decides for its rows. The test is written out here, not
-- left to the parent's policy, so this policy stands on its own.
ALTER POLICY "Members can view contact import rows for accessible batches" ON public.contact_import_rows
  USING (
    EXISTS (
      SELECT 1 FROM public.contact_imports ci
       WHERE ci.id = contact_import_rows.import_id
         AND (private.auth_is_master() OR private.auth_is_in_location(ci.location_id))
         AND ci.location_id = ANY ((SELECT private.auth_contact_read_location_ids())::uuid[])
    )
  );

ALTER POLICY class_bookings_location_read ON public.class_bookings
  USING (
    private.auth_is_in_location(location_id)
    AND location_id = ANY ((SELECT private.auth_contact_read_location_ids())::uuid[])
  );

ALTER POLICY glofox_invoices_select ON public.glofox_invoices
  USING (
    location_id IN (
      SELECT pl.location_id
        FROM public.profile_locations pl
       WHERE pl.profile_id = (SELECT auth.uid())
         AND (SELECT private.auth_is_active_staff())
    )
    AND location_id = ANY ((SELECT private.auth_contact_read_location_ids())::uuid[])
  );

-- Self-check, from the catalog: each of the four policies is still the
-- table's only read policy and now asks the Contacts resolver.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('contact_imports', 'Members can view contact imports at their location'),
      ('contact_import_rows', 'Members can view contact import rows for accessible batches'),
      ('class_bookings', 'class_bookings_location_read'),
      ('glofox_invoices', 'glofox_invoices_select')) v(tbl, pol) LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = ('public.' || r.tbl)::regclass) THEN
      RAISE EXCEPTION 'mig 902: row level security is off on public.%', r.tbl;
    END IF;
    IF (SELECT count(*) FROM pg_policies
         WHERE schemaname = 'public' AND tablename = r.tbl AND cmd IN ('SELECT', 'ALL') AND permissive = 'PERMISSIVE') <> 1
       OR NOT EXISTS (SELECT 1 FROM pg_policies
                       WHERE schemaname = 'public' AND tablename = r.tbl AND policyname = r.pol
                         AND cmd = 'SELECT' AND permissive = 'PERMISSIVE' AND with_check IS NULL
                         AND qual LIKE '%location_id = ANY%'
                         AND qual LIKE '%auth_contact_read_location_ids()%') THEN
      RAISE EXCEPTION 'mig 902: "%" on public.% is not its only read policy on the Contacts permission', r.pol, r.tbl;
    END IF;
  END LOOP;

  RAISE NOTICE 'mig 902: import batches and rows, class bookings and Glofox invoices are read directly only with Contacts at the studio.';
END $$;

COMMIT;
