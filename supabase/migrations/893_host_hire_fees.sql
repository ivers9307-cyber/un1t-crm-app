-- 893 — HIREFEE.1: the per-event venue hire fee, charged to a host's saved card.
-- (plan docs/superpowers/plans/2026-12-02-host-venue-hire-fee.md, task 1;
-- spec docs/superpowers/specs/2026-12-02-host-venue-hire-fee-design.md.)
--
-- NOT APPLIED when this file was written. ORDER: apply this BEFORE the code
-- that depends on it deploys. The heartbeat row for the hourly charge job is
-- NOT here: it is migration 894, applied right after the deploy (a row seeded
-- before its cron exists goes stale and pages people).
--
-- ===========================================================================
-- WHY
-- ===========================================================================
-- A host who runs an event at a studio owes the studio a hire fee. The fee is
-- agreed per host (a default) and can be set per event (an override); the host
-- consents once and leaves a card on file; the CRM charges that card two days
-- before the event, retries a failed charge, and lets staff waive, mark paid
-- or refund. Each event's fee needs one durable record the charge, the retries
-- and the refund all read and write.
--
-- ===========================================================================
-- WHAT
-- ===========================================================================
--   * event_hosts.venue_hire_fee_cents: the host's default fee, whole cents,
--     0 (no fee) to 1,000,000. NOT NULL DEFAULT 0, so every existing host is
--     unchanged. Nine more columns hold the saved card and the consent:
--     stripe_customer_id, hire_payment_method_id, hire_card_brand,
--     hire_card_last4, hire_card_exp_month, hire_card_exp_year (display only),
--     hire_consent_at, hire_consent_version and hire_consent_by (the host
--     user's auth id; no foreign key, a host user can be removed and the
--     consent record must outlive them).
--   * race_events.venue_hire_fee_cents: a per-event override. NULL means "use
--     the host's default"; 0 means "no fee for this event".
--   * public.host_hire_fees: one row per event (race_event_id is unique). The
--     charge state machine lives in status (pending, charging,
--     retry_scheduled, outstanding, charged, waived, refunded, skipped) with
--     attempts, next_attempt_at and the Stripe ids; amount_cents is frozen on
--     the row when it is created. organization_id and venue_location_id are
--     copied at creation so a later change of studio never rewrites history;
--     venue_location_id is SET NULL when a studio is deleted.
--
-- ===========================================================================
-- GRANTS
-- ===========================================================================
-- host_hire_fees is closed to every client session: RLS on, no policy,
-- REVOKE ALL from anon and authenticated (mig 677's default stated
-- explicitly). Service role only; every read and write is a route.
--
-- Column-grant decision for the new event_hosts and race_events columns:
-- none. race_events has no client privilege (mig 682). event_hosts has RLS on
-- and no policy (mig 381), so a client session reads no row of it whatever its
-- table privilege; the card and consent columns are therefore not readable by
-- any client, and no GRANT SELECT (col) is added. Nothing here widens access.
--
-- LOCKS
-- ===========================================================================
-- ALTER TABLE ... ADD COLUMN with a constant default is a catalog change (no
-- rewrite) on event_hosts and race_events; both are small tables. lock_timeout
-- 5s so a stuck session fails the migration rather than queueing every read.
--
-- Idempotent: safe to run twice.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- The host's default fee, saved card and consent.
-- ---------------------------------------------------------------------------
ALTER TABLE public.event_hosts
  ADD COLUMN IF NOT EXISTS venue_hire_fee_cents   integer     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stripe_customer_id     text,
  ADD COLUMN IF NOT EXISTS hire_payment_method_id text,
  ADD COLUMN IF NOT EXISTS hire_card_brand        text,
  ADD COLUMN IF NOT EXISTS hire_card_last4        text,
  ADD COLUMN IF NOT EXISTS hire_card_exp_month    integer,
  ADD COLUMN IF NOT EXISTS hire_card_exp_year     integer,
  ADD COLUMN IF NOT EXISTS hire_consent_at        timestamptz,
  ADD COLUMN IF NOT EXISTS hire_consent_version   text,
  ADD COLUMN IF NOT EXISTS hire_consent_by        uuid;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'event_hosts_venue_hire_fee_cents_check') THEN
    ALTER TABLE public.event_hosts
      ADD CONSTRAINT event_hosts_venue_hire_fee_cents_check
      CHECK (venue_hire_fee_cents BETWEEN 0 AND 1000000);
  END IF;
END $$;

COMMENT ON COLUMN public.event_hosts.venue_hire_fee_cents IS
  'HIREFEE.1 (mig 893): the host''s default venue hire fee per event, whole cents (0 = none). A race_events.venue_hire_fee_cents that is not NULL overrides it.';
COMMENT ON COLUMN public.event_hosts.hire_consent_by IS
  'HIREFEE.1 (mig 893): auth user id of the host user who gave the card-charge consent. No foreign key on purpose: the consent record outlives the user.';

-- ---------------------------------------------------------------------------
-- The per-event override.
-- ---------------------------------------------------------------------------
ALTER TABLE public.race_events
  ADD COLUMN IF NOT EXISTS venue_hire_fee_cents integer;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'race_events_venue_hire_fee_cents_check') THEN
    ALTER TABLE public.race_events
      ADD CONSTRAINT race_events_venue_hire_fee_cents_check
      CHECK (venue_hire_fee_cents IS NULL OR venue_hire_fee_cents BETWEEN 0 AND 1000000);
  END IF;
END $$;

COMMENT ON COLUMN public.race_events.venue_hire_fee_cents IS
  'HIREFEE.1 (mig 893): per-event venue hire fee override, whole cents. NULL = use event_hosts.venue_hire_fee_cents; 0 = no fee for this event.';

-- ---------------------------------------------------------------------------
-- One fee record per event.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.host_hire_fees (
  id                       uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  race_event_id            uuid        NOT NULL UNIQUE REFERENCES public.race_events(id) ON DELETE CASCADE,
  host_id                  uuid        NOT NULL REFERENCES public.event_hosts(id) ON DELETE CASCADE,
  organization_id          uuid        NOT NULL,
  venue_location_id        uuid        REFERENCES public.locations(id) ON DELETE SET NULL,
  amount_cents             integer     NOT NULL,
  currency                 text        NOT NULL DEFAULT 'EUR',
  status                   text        NOT NULL DEFAULT 'pending',
  charge_due_at            timestamptz NOT NULL,
  attempts                 integer     NOT NULL DEFAULT 0,
  next_attempt_at          timestamptz,
  charge_started_at        timestamptz,
  charged_at               timestamptz,
  payment_method_id        text,
  stripe_payment_intent_id text,
  paid_via                 text,
  failure_code             text,
  failure_message          text,
  waived_at                timestamptz,
  waived_by                uuid,
  waive_reason             text,
  refunded_amount_cents    integer     NOT NULL DEFAULT 0,
  refunded_at              timestamptz,
  refunded_by              uuid,
  stripe_refund_id         text,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT host_hire_fees_status_check
    CHECK (status IN ('pending', 'charging', 'retry_scheduled', 'outstanding',
                      'charged', 'waived', 'refunded', 'skipped')),
  CONSTRAINT host_hire_fees_paid_via_check
    CHECK (paid_via IS NULL OR paid_via IN ('auto', 'host_paid'))
);

CREATE INDEX IF NOT EXISTS host_hire_fees_status_due_idx
  ON public.host_hire_fees (status, charge_due_at);
CREATE INDEX IF NOT EXISTS host_hire_fees_host_idx
  ON public.host_hire_fees (host_id);

ALTER TABLE public.host_hire_fees ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.host_hire_fees FROM anon, authenticated;

-- The same updated_at trigger function event_hosts uses (mig 381).
DROP TRIGGER IF EXISTS host_hire_fees_updated_at ON public.host_hire_fees;
CREATE TRIGGER host_hire_fees_updated_at BEFORE UPDATE ON public.host_hire_fees
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

COMMENT ON TABLE public.host_hire_fees IS
  'HIREFEE.1 (mig 893): one venue hire fee per event (race_event_id unique) and its charge state machine (pending, charging, retry_scheduled, outstanding, charged, waived, refunded, skipped). amount_cents is frozen at creation. Written only by the hire-fee routes and the hourly host-hire-fees job. Service role only: RLS on, no policy.';

COMMIT;
