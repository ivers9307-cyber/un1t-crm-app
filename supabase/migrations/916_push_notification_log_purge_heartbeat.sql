-- 916 — PUSH-HISTORY.1: the heartbeat row for the purge of the push history.
--
-- NOT APPLIED when this file was written. APPLY RIGHT AFTER the code that
-- ships /api/cron/purge-push-notification-log DEPLOYS, not before: a row
-- seeded early goes stale after interval + grace and pages for a cron that
-- does not exist yet (the mig 802, 905 and 913 rule). Mig 915, the table, is
-- the other way round: applied before the code deploys.
--
-- WHAT THE CRON DOES
-- ──────────────────
-- public.push_notification_log (mig 915) holds one row per person per push
-- they were sent, for the phone's Notifications screen. The cron deletes a
-- row 30 days after created_at. The table is new, so the first runs have
-- nothing to remove.
--
-- THE HEARTBEAT
-- ─────────────
-- Daily at 04:43 UTC (vercel.json). expected_interval 86400s, grace 43200s:
-- one missed day plus half a day before it pages. Born healthy (last_ok_at =
-- now()) so it cannot page before the first real tick.
--
-- Forward-only and idempotent: ON CONFLICT on the row. No DDL, so no advisor
-- run is needed.

BEGIN;

INSERT INTO public.cron_heartbeats (name, last_ok_at, expected_interval_seconds, grace_seconds, notes)
VALUES (
  'purge-push-notification-log',
  now(),
  86400,
  43200,
  'PUSH-HISTORY.1 — daily 30-day retention purge of the push history: public.push_notification_log rows whose created_at is older than 30 days (mig 915). Pages with .range() (500 ids a page, at most 20 pages a run); stamps only on a clean run, idle runs included; a failed scan or delete answers 500 and does not stamp. last_outcome carries { cutoff, deleted }.'
)
ON CONFLICT (name) DO UPDATE
  SET last_ok_at = now(),
      expected_interval_seconds = EXCLUDED.expected_interval_seconds,
      grace_seconds = EXCLUDED.grace_seconds,
      notes = EXCLUDED.notes;

COMMIT;
