-- 947 MIACARD.1 — a heartbeat row for the payment-watch arm of the */15
-- agent-followups cron. Without it, an arm that fails every tick would leave
-- members waiting for a confirmation and page nobody.
--
-- Stamped only on a run with no errors (src/lib/cron-arm-health.js
-- paymentWatchArmHealthy). Same cadence and grace as 'trial-done-outreach'
-- (mig 757): one missed tick never pages, two in a row do.
--
-- APPLY RIGHT AFTER THE CODE DEPLOYS: it is born healthy and goes stale 40
-- minutes later unless the deployed route stamps it.
insert into public.cron_heartbeats (name, expected_interval_seconds, grace_seconds, last_ok_at, notes)
values (
  'mia-payment-watch', 900, 1500, now(),
  'MIACARD.1 arm of the */15 agent-followups cron: confirms or hands over the payments Mia is watching (src/lib/agent/payment-watch-runner.js). STALE = the watch list or a watch failed on every tick for 40 minutes: members may be waiting for a confirmation. Read the agent-payment-watch log lines.'
)
on conflict (name) do update
  set last_ok_at = now(),
      expected_interval_seconds = excluded.expected_interval_seconds,
      grace_seconds = excluded.grace_seconds,
      notes = excluded.notes;
