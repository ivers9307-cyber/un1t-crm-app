-- 931 — TRIALHAND.1: heartbeat row for the "paid trial needs a person" push.
--
-- sweepTrialNeedsHandPushes (src/lib/trial-needs-hand-push.js) is an arm of
-- the */2 Vercel cron /api/cron/process-trial-purchases. The route stamps
-- 'trial-needs-hand-push' only when the sweep returned ok (the purchases, the
-- record of earlier sends and the studios could be read, no throw); a tick
-- with nothing waiting, or one that held its push for staff push hours, is
-- clean and stamps. A push that reached no device is a count in last_outcome,
-- not a fault.
-- stampHeartbeat() is UPDATE-only:
--
--   APPLY THIS MIGRATION RIGHT AFTER THE CODE DEPLOYS.
--
-- (Mig 930, the 'refunded' status, goes in BEFORE the deploy.) A row seeded
-- before the code that stamps it is live goes stale after interval + grace and
-- pages for nothing. Until the row exists the arm still runs and still sends:
-- only its stamp is a no-op.
--
-- Cadence: 120s interval (the parent's */2), 600s grace, so STALE 12 minutes
-- after the last clean run: four missed ticks never page, six do (mig 806's
-- sizing). Born healthy (last_ok_at = now()); a replay re-arms it
-- (last_outcome is left alone). Tune the grace in a new migration.
--
-- grant: none (no new relation)

INSERT INTO public.cron_heartbeats (name, last_ok_at, expected_interval_seconds, grace_seconds, notes)
VALUES (
  'trial-needs-hand-push',
  now(),
  120,
  600,
  'TRIALHAND.1 — the "paid trial needs a person" push arm (src/lib/trial-needs-hand-push.js sweepTrialNeedsHandPushes) of the */2 Vercel cron /api/cron/process-trial-purchases. No route or vercel.json entry of its own. Tells a studio''s owners and managers, once per purchase (push_event_sends key trial_needs_hand:<purchase id>) and only inside staff push hours, about a PAID trial_purchases row stopped at needs_review in the last 24 hours: the money is in and the plan is not on the account. Stamped ONLY when the sweep returned ok; nothing waiting, or a push held for staff hours, is clean and stamps. Independent of the parent row. STALE = no clean sweep for 12 minutes: read the trial-needs-hand-push / process-trial-purchases logError lines (a read of the purchases, of push_event_sends or of the studios that failed; nothing is sent on such a tick). The alert email is sent at the moment of refusal and does not depend on this arm.'
)
ON CONFLICT (name) DO UPDATE
  SET last_ok_at = now(),
      expected_interval_seconds = EXCLUDED.expected_interval_seconds,
      grace_seconds = EXCLUDED.grace_seconds,
      notes = EXCLUDED.notes;

-- Self-check (POST-state): the row exists on exactly the intended schedule.
DO $$
BEGIN
  PERFORM 1 FROM public.cron_heartbeats h
   WHERE h.name = 'trial-needs-hand-push'
     AND h.expected_interval_seconds = 120
     AND h.grace_seconds = 600;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'mig 931: cron_heartbeats row trial-needs-hand-push did not end up on expected_interval_seconds 120 + grace_seconds 600; nothing was applied';
  END IF;
END $$;
