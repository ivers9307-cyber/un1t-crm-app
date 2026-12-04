-- 898 — BIZBRIEF.1: paused and behind-on-payment counts on the daily snapshot.
-- (docs/superpowers/specs/2026-12-03-business-brief-design.md)
--
-- APPLIED to the live database on 3 Dec 2026 (Richard's go-ahead), before the
-- code that depends on it deployed:
-- the membership-snapshot cron then writes these two columns in its upsert,
-- and an upsert naming a column the table does not have fails the whole row
-- (the daily trend would gap).
--
-- WHY
-- membership_snapshots (mig 224) keeps one row per studio per day, so a count
-- can be compared with the same count a week earlier. It has the member
-- counts but not how many memberships were paused or behind on payment, so
-- those two had no daily history: only churn_radar_snapshots' Monday figure,
-- whose "overdue" is worked out from glofox_invoices (a table the rules call
-- stale for what is owed). The weekly business brief compares both week over
-- week, so the nightly snapshot records them from now on.
--
-- WHAT
--   * public.membership_snapshots gains
--       paused  integer NULL  — members whose membership is paused that day
--       behind  integer NULL  — members behind on payment that day
--     NULL means "not recorded" (every row before this migration, and a day
--     the read failed): unknown, never zero. Both are checked >= 0.
--
-- Definitions (the readers are memberStanding in src/lib/membership/reads):
--   Glofox studio:      a recurring member (status member / credit_member,
--                       type time) whose state is 'paused' / 'locked'.
--   un1t.online studio: a member with a paused subscription and none billing;
--                       a member the past-due read lists (pastDue).
--
-- GRANTS: membership_snapshots is granted to authenticated at TABLE level
-- (SELECT/INSERT/UPDATE/DELETE, bound by its RLS policies), not per column,
-- so the new columns are covered by the existing grant and need none of
-- their own. They are counts, not personal data: the same audience that may
-- read the member counts may read these.
--
-- No backfill: history starts the first night after this is applied.
-- ADD COLUMN with no default is a catalogue change only (no table rewrite).
-- Forward-only. Safe to run twice (IF NOT EXISTS; the checks are dropped and
-- re-added). Rollback: drop the two columns.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.membership_snapshots
  ADD COLUMN IF NOT EXISTS paused integer,
  ADD COLUMN IF NOT EXISTS behind integer;

ALTER TABLE public.membership_snapshots
  DROP CONSTRAINT IF EXISTS membership_snapshots_paused_check,
  DROP CONSTRAINT IF EXISTS membership_snapshots_behind_check;

ALTER TABLE public.membership_snapshots
  ADD CONSTRAINT membership_snapshots_paused_check CHECK (paused IS NULL OR paused >= 0),
  ADD CONSTRAINT membership_snapshots_behind_check CHECK (behind IS NULL OR behind >= 0);

COMMENT ON COLUMN public.membership_snapshots.paused IS 'Members whose membership was paused that day; NULL = not recorded (BIZBRIEF.1).';
COMMENT ON COLUMN public.membership_snapshots.behind IS 'Members behind on payment that day; NULL = not recorded (BIZBRIEF.1).';

COMMIT;
