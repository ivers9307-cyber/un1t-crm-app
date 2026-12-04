-- 899 — HIREFEE.2: the reason a venue hire fee was refunded, kept in the CRM,
-- and event_hosts closed to every client session.
-- (follow-up to migrations 893 and 896.)
--
-- NOT APPLIED when this file was written. ORDER: apply it BEFORE the HIREFEE.2
-- code deploys: the staff refund route and the platform Stripe webhook write
-- this column, and the staff fee list reads it, so the code fails on a
-- database without it. The REVOKE changes nothing any code relies on (no
-- client session reads or writes event_hosts; see GRANTS), so it may go first.
--
-- ===========================================================================
-- WHY
-- ===========================================================================
-- The reason staff type when they refund a venue hire fee went only to the
-- Stripe refund's metadata: the CRM itself could not say why a fee was
-- refunded. A refund made in the Stripe dashboard (recorded by the new
-- platform webhook, /api/webhooks/stripe-platform) had no reason at all.
--
-- event_hosts now holds the host's Stripe customer id, saved card (payment
-- method id, brand, last 4, expiry) and card consent (migration 893), yet
-- `authenticated` still held the Supabase default TABLE-level SELECT, INSERT,
-- UPDATE and DELETE on it. Only RLS (on since mig 381, with no policy) kept a
-- client session out: one policy added later, for any reason, would have
-- opened every card and consent column with it.
--
-- ===========================================================================
-- WHAT
-- ===========================================================================
--   * public.host_hire_fees.refund_reason text NULL. NULL means no refund, or
--     a refund recorded before this column existed. The staff refund route
--     writes the reason typed (a later partial refund replaces it with the
--     newest); the platform webhook writes 'Refunded in Stripe' whenever it
--     is the writer that raises the refunded total.
--     Shown to staff on the host's Venue hire card; never to the host.
--   * REVOKE ALL ON public.event_hosts FROM authenticated, anon.
--
-- ===========================================================================
-- GRANTS
-- ===========================================================================
--   * host_hire_fees: none. Server-only (mig 893: RLS on, no policy, REVOKE
--     ALL from anon and authenticated); every read and write is a
--     service-role route. column-grant: withheld host_hire_fees.refund_reason.
--   * event_hosts: REVOKE ALL from authenticated and anon, so the table is
--     closed by privilege, not only by RLS-with-no-policy. Checked before
--     writing this: no client-session code (src/ browser files, shared/,
--     mobile/, champ-app), RLS policy, view or function reads event_hosts;
--     every read and write is a service-role route (the host portal's
--     withHostAuth routes, the staff /api/hosts routes, the charge run).
--     It is not a column-granted table, so the table-level REVOKE withdraws
--     no column list anyone relies on. service_role and postgres keep theirs.
--     After this, adding a policy to event_hosts opens nothing until a
--     migration grants named privileges (never the card, customer or consent
--     columns).
--
-- ADD COLUMN with no default is a catalogue change only (no table rewrite);
-- REVOKE is a catalogue change too. Forward-only. Idempotent: safe to run
-- twice. Rollback: drop the column; GRANT SELECT, INSERT, UPDATE, DELETE ON
-- public.event_hosts TO authenticated (not advised).

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.host_hire_fees
  ADD COLUMN IF NOT EXISTS refund_reason text;

COMMENT ON COLUMN public.host_hire_fees.refund_reason IS
  'HIREFEE.2 (mig 899): why the fee was refunded. The newest staff reason, or ''Refunded in Stripe'' for a refund the CRM did not make. NULL = none recorded. Staff only.';

-- event_hosts holds the host's Stripe customer, saved card and consent:
-- service role only.
REVOKE ALL ON public.event_hosts FROM authenticated, anon;

COMMIT;
