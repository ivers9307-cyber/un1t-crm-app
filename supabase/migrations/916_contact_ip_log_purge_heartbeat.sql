-- 916 — IPLOG.1: the heartbeat row for the contact IP log's purge.
--
-- APPLY RIGHT AFTER the code that ships /api/cron/purge-contact-ip-log
-- DEPLOYS, not before: a row seeded early goes stale after interval + grace
-- and pages for a cron that does not exist yet (the mig 802, 890, 905 and 913
-- rule).
--
-- WHAT THE CRON DOES
-- ──────────────────
-- Each day it deletes the rows of public.contact_ip_log (mig 915) that are
-- more than 365 days old. An IP address is personal data and is kept for a
-- year, no longer.
--
-- THE HEARTBEAT
-- ─────────────
-- Daily at 05:05 UTC (vercel.json). expected_interval 86400s, grace 43200s:
-- one missed day plus half a day before it pages. Born healthy (last_ok_at =
-- now()) so it cannot page before the first real tick.
--
-- Forward-only and idempotent: ON CONFLICT on the row. No DDL, so no advisor
-- run is needed.

BEGIN;

INSERT INTO public.cron_heartbeats (name, last_ok_at, expected_interval_seconds, grace_seconds, notes)
VALUES (
  'purge-contact-ip-log',
  now(),
  86400,
  43200,
  'IPLOG.1 — daily purge of contact_ip_log rows older than 365 days. Stamps on a clean run, an idle one included; a failed scan or delete does not stamp.'
)
ON CONFLICT (name) DO UPDATE
  SET last_ok_at = now(),
      expected_interval_seconds = EXCLUDED.expected_interval_seconds,
      grace_seconds = EXCLUDED.grace_seconds,
      notes = EXCLUDED.notes;

COMMIT;
