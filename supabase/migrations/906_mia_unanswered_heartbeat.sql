-- 906 — MIAFIRST.1: the heartbeat row for the five-minute check on customer
-- WhatsApp messages that nobody answered.
--
-- APPLY RIGHT AFTER the code that ships /api/cron/mia-unanswered DEPLOYS, not
-- before: a row seeded early goes stale after interval + grace and pages for
-- a cron that does not exist yet (the mig 802 and 890 rule).
--
-- WHAT THE CRON DOES
-- ──────────────────
-- The WhatsApp webhook now answers Meta before the customer's message is
-- answered, so a turn that never ran or was cut off leaves a saved message
-- with no reply and no decision row. Every five minutes the cron reads the
-- last 30 minutes of inbound whatsapp_messages and, for a thread's newest
-- message that is 4 to 30 minutes old and has neither a reply nor a real
-- agent_decisions row, tries the answer once (an 'unanswered_retry' decision
-- row marks the try) and, if it is still unanswered four minutes later or is
-- already more than 15 minutes old, alerts the studio's staff (an
-- 'unanswered_alert' row marks the alert). It writes nothing else.
--
-- THE HEARTBEAT
-- ─────────────
-- Every 5 minutes (vercel.json). expected_interval 300s, grace 900s: three
-- missed runs before it pages, because a run that retries a turn can take a
-- few minutes. Born healthy (last_ok_at = now()) so it cannot page before the
-- first real tick. One message failing is counted in last_outcome.failed and
-- the run still stamps; a read that failed answers 500 and does not stamp.
--
-- Forward-only and idempotent: ON CONFLICT on the row. No DDL, so no advisor
-- run is needed.

BEGIN;

INSERT INTO public.cron_heartbeats (name, last_ok_at, expected_interval_seconds, grace_seconds, notes)
VALUES (
  'mia-unanswered',
  now(),
  300,
  900,
  'MIAFIRST.1 — every 5 minutes: finds a customer WhatsApp message 4 to 30 minutes old with no reply and no agent decision, retries the answer once, then alerts staff. Reads whatsapp_messages, agent_decisions and whatsapp_conversations; writes only agent_decisions rows (unanswered_retry, unanswered_alert) and the hand-off stamp. last_outcome carries { checked, retried, alerted, held, failed }, counts only.'
)
ON CONFLICT (name) DO UPDATE
  SET last_ok_at = now(),
      expected_interval_seconds = EXCLUDED.expected_interval_seconds,
      grace_seconds = EXCLUDED.grace_seconds,
      notes = EXCLUDED.notes;

COMMIT;
