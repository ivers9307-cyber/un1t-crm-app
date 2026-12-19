-- 919 HOSTEARN.1 — what the payment processor took for an event payment.
--
-- NOT APPLIED when this file was written. ORDER: apply it BEFORE the code
-- deploys: the host earnings read (src/lib/host-revenue.js) selects this
-- column by name, so the host Overview, Earnings and Statements all fail on a
-- database without it. Refresh the schema snapshot files after it is applied.
--
-- ===========================================================================
-- WHY
-- ===========================================================================
-- A host's event payment is a direct charge on the host's own Stripe account.
-- The buyer pays the ticket plus the booking fee; the platform keeps the
-- booking fee; Stripe takes its processing fee out of the HOST's balance. The
-- host portal showed the ticket price as "Net to you", which is more than
-- reaches the host, because the processing fee was recorded nowhere.
--
-- ===========================================================================
-- WHAT
-- ===========================================================================
--   * public.race_payments.provider_fee_cents integer NULL: the processor's
--     fee for this payment in minor units of the payment's currency, as the
--     processor itself reports it (for Stripe, the charge's balance
--     transaction fee lines other than the application fee). Written once,
--     after the payment completes, by recordStripeProcessingFee
--     (src/lib/stripe-processing-fee.js).
--   * NULL means NOT RECORDED, never "no fee": every reader shows a net that
--     says it is before processing fees. A fee is never estimated.
--   * No backfill here. Every existing row stays NULL until a backfill reads
--     each completed Stripe payment's balance transaction from Stripe.
--
-- ===========================================================================
-- GRANTS
-- ===========================================================================
--   * none. race_payments has no client privilege and no policy (mig 682): the
--     column is read and written by service-role code alone, and reaches a
--     host only as sums through host-revenue.js. The self-check below fails
--     the migration if a client role can read it.
--
-- Forward-only and idempotent.

BEGIN;

ALTER TABLE public.race_payments
  ADD COLUMN IF NOT EXISTS provider_fee_cents integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.race_payments'::regclass
      AND conname = 'race_payments_provider_fee_cents_nonneg'
  ) THEN
    ALTER TABLE public.race_payments
      ADD CONSTRAINT race_payments_provider_fee_cents_nonneg
      CHECK (provider_fee_cents IS NULL OR provider_fee_cents >= 0);
  END IF;
END $$;

COMMENT ON COLUMN public.race_payments.provider_fee_cents IS
  'The payment processor''s fee for this payment, in minor units of its currency, as the processor reports it (Stripe: the charge''s balance transaction fee lines other than the application fee). Written once after the payment completes (recordStripeProcessingFee). NULL = not recorded, never "no fee": readers show the net as before processing fees. Never estimated. Migration 919.';

-- Self-check (POST-state): the column exists, is a nullable integer, and no
-- client role can read or write it.
DO $$
DECLARE
  v_role text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'race_payments'
      AND column_name = 'provider_fee_cents'
      AND data_type = 'integer' AND is_nullable = 'YES'
  ) THEN
    RAISE EXCEPTION 'mig 919: race_payments.provider_fee_cents missing or not a nullable integer; nothing was applied';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF has_column_privilege(v_role, 'public.race_payments', 'provider_fee_cents', 'SELECT')
       OR has_column_privilege(v_role, 'public.race_payments', 'provider_fee_cents', 'UPDATE')
       OR has_column_privilege(v_role, 'public.race_payments', 'provider_fee_cents', 'INSERT') THEN
      RAISE EXCEPTION 'mig 919: role % holds a privilege on race_payments.provider_fee_cents; nothing was applied', v_role;
    END IF;
  END LOOP;
  RAISE NOTICE 'mig 919: race_payments.provider_fee_cents added; service role only.';
END $$;

COMMIT;
