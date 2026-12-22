-- 926 — CRONPAUSE.1: sixteen crons nothing uses come off the schedule, and
-- their heartbeat rows go with them.
--
-- Their vercel.json entries go in the same PR; their routes stay. A row left
-- behind would go stale and page (src/lib/stale-job-watchdog.js).
--
-- Apply as soon as the code is live. Until then the old jobs still run and stamp
-- these rows; long after, the watchdog reports them as stopped.
--
-- To bring one back: its vercel.json entry, its name moved from PAUSED_CRONS to
-- STAMPED_HEARTBEATS (src/lib/stamped-heartbeats.js), and a new migration
-- inserting its row. What each one had:
--
--   name                           schedule      interval   grace (seconds)
--   equipment-inspection-reminder  0 * * * *        86400    7200
--   equipment-inspection-sweep     0 * * * *        86400    7200
--   expand-hyrox-weeks             0 3 * * *        86400   43200
--   hyrox-class-reminder           */5 * * * *        300     600
--   notify-onboarding-pace         30 * * * *       86400    7200
--   notify-streak-at-risk          0 * * * *        86400    7200
--   notify-winback                 0 * * * *        86400    7200
--   open-week-reminders            */15 * * * *       900    1800
--   publish-hyrox-board            */5 * * * *        300     600
--   race-timing-events             */15 * * * *       900     240
--   run-challenge-events           0 * * * *        86400    7200
--   run-strava-exports             */2 * * * *        120      90
--   strava-import                  */5 * * * *        300     600
--   sync-segment-memberships       */5 * * * *        300     600
--   wallet-monthly-reset           10 5 * * *     2678400  259200
--   wallet-overage-draws           10 3 * * *       86400   21600

BEGIN;

DELETE FROM public.cron_heartbeats WHERE name IN (
  'equipment-inspection-reminder',
  'equipment-inspection-sweep',
  'expand-hyrox-weeks',
  'hyrox-class-reminder',
  'notify-onboarding-pace',
  'notify-streak-at-risk',
  'notify-winback',
  'open-week-reminders',
  'publish-hyrox-board',
  'race-timing-events',
  'run-challenge-events',
  'run-strava-exports',
  'strava-import',
  'sync-segment-memberships',
  'wallet-monthly-reset',
  'wallet-overage-draws'
);

COMMIT;
