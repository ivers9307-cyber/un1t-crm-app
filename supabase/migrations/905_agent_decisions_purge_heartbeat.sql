-- 905 — MIAMEASURE.1: the heartbeat row for the purge of Mia's turn records.
--
-- APPLY RIGHT AFTER the code that ships /api/cron/purge-agent-decisions
-- DEPLOYS, not before: a row seeded early goes stale after interval + grace
-- and pages for a cron that does not exist yet (the mig 802 and 890 rule).
--
-- WHAT THE CRON DOES
-- ──────────────────
-- public.agent_decisions (mig 436) holds one row for each of Mia's turns and
-- was kept for ever. The cron deletes a row 180 days after created_at (the
-- owner's call, 8 Dec 2026). Its FIRST run removes every row already older
-- than that, up to 10,000 rows a run; that cannot be undone.
--
-- THE HEARTBEAT
-- ─────────────
-- Daily at 04:55 UTC (vercel.json). expected_interval 86400s, grace 43200s:
-- one missed day plus half a day before it pages. Born healthy (last_ok_at =
-- now()) so it cannot page before the first real tick.
--
-- Forward-only and idempotent: ON CONFLICT on the row. No DDL, so no advisor
-- run is needed.

BEGIN;

INSERT INTO public.cron_heartbeats (name, last_ok_at, expected_interval_seconds, grace_seconds, notes)
VALUES (
  'purge-agent-decisions',
  now(),
  86400,
  43200,
  'MIAMEASURE.1 — daily 180-day retention purge of the record of Mia''s turns: public.agent_decisions rows whose created_at is older than 180 days (mig 436). Pages with .range() (500 ids a page, at most 20 pages a run); stamps only on a clean run, idle runs included; a failed scan or delete answers 500 and does not stamp. last_outcome carries { cutoff, deleted }.'
)
ON CONFLICT (name) DO UPDATE
  SET last_ok_at = now(),
      expected_interval_seconds = EXCLUDED.expected_interval_seconds,
      grace_seconds = EXCLUDED.grace_seconds,
      notes = EXCLUDED.notes;

COMMIT;
