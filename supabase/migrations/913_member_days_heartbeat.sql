-- 913 — RETAIN.2: the heartbeat row for the daily member record.
--
-- APPLY RIGHT AFTER the code that ships /api/cron/member-days DEPLOYS, not
-- before: a row seeded early goes stale after interval + grace and pages for a
-- cron that does not exist yet (the mig 802, 890 and 905 rule).
--
-- WHAT THE CRON DOES
-- ──────────────────
-- Each day it writes every studio's member record: one row a member for the
-- studio's own day, and the changes since the day before. A studio with no
-- membership platform is skipped and counted; a studio whose source cannot be
-- read is logged and never written.
--
-- THE HEARTBEAT
-- ─────────────
-- Daily at 04:37 UTC (vercel.json), off the quarter hours, clear of the
-- un1t.online pull. expected_interval 86400s, grace 43200s:
-- one missed day plus half a day before it pages. Born healthy (last_ok_at =
-- now()) so it cannot page before the first real tick.
--
-- Forward-only and idempotent: ON CONFLICT on the row. No DDL, so no advisor
-- run is needed.

BEGIN;

INSERT INTO public.cron_heartbeats (name, last_ok_at, expected_interval_seconds, grace_seconds, notes)
VALUES (
  'member-days',
  now(),
  86400,
  43200,
  'RETAIN.2 — daily write of each studio''s member record (one row a member for the studio''s day, and the changes since the day before). Stamps when at least one studio was written (also when another studio''s source could not be read: success stays true then) or no studio has a membership platform, with success false when a studio failed among others; a failed studio list, every studio failing, or every source unreadable answers 500 and does not stamp. last_outcome carries { studios_ok, studios_failed, skipped_unknown }.'
)
ON CONFLICT (name) DO UPDATE
  SET last_ok_at = now(),
      expected_interval_seconds = EXCLUDED.expected_interval_seconds,
      grace_seconds = EXCLUDED.grace_seconds,
      notes = EXCLUDED.notes;

COMMIT;
