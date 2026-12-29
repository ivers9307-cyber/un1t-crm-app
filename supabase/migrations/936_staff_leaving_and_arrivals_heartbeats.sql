-- 936 — ONBOARD.2: heartbeat rows for two arms that ride existing crons.
--
-- APPLY RIGHT AFTER the ONBOARD.2 code DEPLOYS, not before: a row seeded early
-- goes stale after interval + grace and pages for a job that does not exist yet.
--
--   'staff-leaving'          hourly, on /api/cron/contract-reminders: doors go
--                            off after somebody's last day; a week before it,
--                            managers are told. A door system that stays down
--                            leaves the row unstamped, so it pages after 3 hours.
--   'purge-staff-arrivals'   daily, on /api/cron/purge-contact-ip-log: staff
--                            arrivals over three years old are deleted, and the
--                            stamp on their shift cleared. The deleting starts
--                            with the deploy, not with this row. The oldest
--                            arrival is from May 2026, so nothing goes before
--                            May 2029.
--
-- Forward-only and idempotent. No DDL, so no advisor run is needed.

BEGIN;

INSERT INTO public.cron_heartbeats (name, last_ok_at, expected_interval_seconds, grace_seconds, notes)
VALUES
  ('staff-leaving', now(), 3600, 7200,
   'ONBOARD.2 — hourly arm of contract-reminders (src/lib/staff-leaving-run.js): turns off doors after a last day, emails managers a week before. Stamps only when every door that had to go off did and every notice due went out. last_outcome carries { doors_closed, doors_failed, told, notices_failed }.'),
  ('purge-staff-arrivals', now(), 86400, 43200,
   'ONBOARD.2 — daily arm of purge-contact-ip-log (src/lib/staff-arrivals-purge.js): deletes staff_attendance_events and clears shift_assignments.arrived_at older than three years. last_outcome carries { cutoff, deleted, cleared }.')
ON CONFLICT (name) DO UPDATE
  SET last_ok_at = now(),
      expected_interval_seconds = EXCLUDED.expected_interval_seconds,
      grace_seconds = EXCLUDED.grace_seconds,
      notes = EXCLUDED.notes;

COMMIT;
