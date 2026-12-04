-- 894 — HIREFEE.1: heartbeat row for the hourly host-hire-fees charge job.
--
-- The job (/api/cron/host-hire-fees) charges each host's saved card for an
-- event's venue hire fee 2 days before the event (09:00 on the venue studio's
-- clock) and retries a failed charge. It stamps this row only on a run that
-- did not fail.
--
-- WHY THIS IS SEPARATE FROM 893: the schema (893) is applied early, before
-- the code deploys. A heartbeat row seeded before its cron exists is never
-- stamped, goes stale and pages people.
--
--   ORDER: APPLY THIS MIGRATION RIGHT AFTER THE HIREFEE.1 CODE DEPLOYS.
--   Re-applying re-arms the row (last_ok_at = now()).
--
-- Cadence: 3600s interval, 5400s grace, so STALE 2.5 hours after the last
-- clean run. Born healthy (last_ok_at = now()).
--
-- DML only. grant: none (no new relation)

INSERT INTO public.cron_heartbeats (name, last_ok_at, expected_interval_seconds, grace_seconds, notes)
VALUES (
  'host-hire-fees',
  now(),
  3600,
  5400,
  'HIREFEE.1 — the hourly job that charges each host''s saved card for an event''s venue hire fee 2 days before the event (09:00 on the venue studio''s clock) and retries a failed charge up to 3 more times, 60 minutes apart. Stamped only by a run that did not fail. STALE = no clean run for 2.5 hours: read the host-hire-fees logError lines.'
)
ON CONFLICT (name) DO UPDATE SET last_ok_at = now();
