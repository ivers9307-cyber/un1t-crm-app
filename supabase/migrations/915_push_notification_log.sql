-- 915 — PUSH-HISTORY.1: the history of pushes a staff member was sent.
--
-- NOT APPLIED when this file was written. APPLY BEFORE the code deploys (the
-- usual order): until the table exists sendPush's history write fails, which
-- loses no push (the write is best-effort and comes after the send) but logs
-- an error on every send. The purge cron's heartbeat row is mig 916, applied
-- right AFTER the code deploys.
--
-- ===========================================================================
-- WHY
-- ===========================================================================
-- A push that was missed is gone: iOS drops it from the lock screen once the
-- phone is unlocked, and the app kept nothing. A staff member who saw "you
-- were sent something" had nowhere to look for what it was. The phone app now
-- has a Notifications screen that lists the pushes sent to the signed-in
-- person in the last 30 days, each opening the screen the push itself would
-- have opened. This table is what that list reads.
--
-- ===========================================================================
-- WHAT
-- ===========================================================================
--   * public.push_notification_log, one row per PERSON per push that Expo
--     accepted for at least one of their devices (two phones, one row):
--       id          uuid, primary key
--       profile_id  who it was sent to (cascade with the profile; a staff
--                   profile is never deleted, so this is belt and braces)
--       location_id the studio the push belonged to, when the sender said
--                   one. No foreign key on purpose: the write is one insert
--                   for every recipient and must never be refused because of
--                   a studio id, and nothing joins on it.
--       category    the push category (time_off, whatsapp, …), when it had one
--       title, body what the phone showed
--       data        the push's own data object: the type and ids the app's
--                   tap handler routes on. The history row is opened by the
--                   same handler, from this.
--       created_at  when it was sent
--   * Indexes: (profile_id, created_at DESC) for "my newest pushes", the only
--     read; (created_at) for the 30-day purge.
--   * WHO WRITES: sendPush only (src/lib/push.js through
--     src/lib/push-history.js), on the service role, after Expo has answered.
--     A push with no title is not written. A failed write is logged and never
--     changes what sendPush sends or reports.
--   * WHO READS: GET /api/mobile/notifications, on the service role, and only
--     the signed-in person's own rows (profile_id = the session's user id,
--     never a parameter). The rows hold what the push showed, which can be a
--     customer's name or the start of a message, so nobody reads another
--     person's.
--   * Closed to every client session: RLS on, no policy, REVOKE ALL from anon
--     and authenticated (mig 677 already makes that the default for a new
--     public table; it is stated anyway). The phone never reads it directly.
--   * HOW LONG: 30 days. /api/cron/purge-push-notification-log deletes a row
--     30 days after created_at, and the read route asks for no row older than
--     that, so a late purge shows nobody an older push.
--   * NO cron_heartbeats row here: that is mig 916.
--
-- Forward-only and idempotent (IF NOT EXISTS throughout; the REVOKE and the
-- comment can run again). Run the security advisor afterwards: the expected
-- finding is the rls_enabled_no_policy INFO for the new table, which is the
-- intended posture (service role only).
--
-- Rollback: DROP TABLE public.push_notification_log; (history only: nothing
-- else refers to it, and the app shows an empty list without it).

CREATE TABLE IF NOT EXISTS public.push_notification_log (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id  uuid        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  location_id uuid,
  category    text,
  title       text        NOT NULL,
  body        text,
  data        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS push_notification_log_profile_created_idx
  ON public.push_notification_log (profile_id, created_at DESC);

CREATE INDEX IF NOT EXISTS push_notification_log_created_idx
  ON public.push_notification_log (created_at);

ALTER TABLE public.push_notification_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_notification_log FROM anon, authenticated;

COMMENT ON TABLE public.push_notification_log IS
  'PUSH-HISTORY.1: one row per person per push Expo accepted (title, body, category, the push''s data). Written only by sendPush, best-effort, after the send. Read only by GET /api/mobile/notifications, the signed-in person''s own rows. Service role only (RLS on, no policy); purged after 30 days.';
