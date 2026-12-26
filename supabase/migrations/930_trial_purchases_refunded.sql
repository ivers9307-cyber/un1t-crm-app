-- 930 — TRIALHAND.1: a paid trial a person refunded can be closed as 'refunded'.
--
-- WHY. A paid trial whose plan could not be put on the account stops at
-- 'needs_review' (the money is in, the plan is not). Until now the only way
-- out was 'granted'. When Glofox refuses the plan as "once per person" there is
-- nothing to retry, and the right answer is often a refund; a card that had
-- been refunded could only be closed by marking it granted, which is false, or
-- left open for ever. The Approvals card's Mark refunded button
-- (POST /api/trial-purchases/[id]/review, action 'refunded') writes the new
-- status once a person has refunded the payment.
--
-- WHAT. trial_purchases_status_check admits 'refunded' beside the ten statuses
-- of mig 764. Nothing else changes: no table, column, index, grant or function,
-- and no row is touched.
--
-- What a 'refunded' row is, for the readers of this table:
--   - payment_status stays 'paid': the money did come in, and the refund itself
--     is recorded on the order (orders.refunded_at / refunded_amount_cents),
--     never here. This status moves no money;
--   - it is not a paid-trial claim (shared/pipelines/paid-trial.js counts
--     granted, or paid and queued / processing / needs_review), so the buyer
--     leaves the paid trial board and is no trial for the sales brief;
--   - it is not a sale for the two numbers that count sales from this table:
--     the weekly brief's trials_bought and the board report's offer revenue
--     both skip it (the revenue also takes off what the order shows refunded);
--   - last_error and grant are kept: the door check reads them, and a buyer
--     Glofox refused as "once per person" is stopped before payment next time
--     (src/lib/trial-eligibility.js, reason glofox_bought_once).
--
-- GRANTS: none. trial_purchases has been closed to every client session since
-- mig 762; only the service-role route writes the status.
--
-- Apply BEFORE the code deploys: the new route writes 'refunded', which the
-- old rule refuses (the button would answer write_failed and change nothing).
-- The old code never writes it. Forward-only and safe to run twice.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.trial_purchases
  DROP CONSTRAINT IF EXISTS trial_purchases_status_check;
ALTER TABLE public.trial_purchases
  ADD CONSTRAINT trial_purchases_status_check
  CHECK (status IN ('awaiting_payment', 'queued', 'processing', 'granted', 'needs_review', 'failed',
                    'payment_failed', 'help_requested', 'handled', 'expired', 'refunded'));

COMMENT ON CONSTRAINT trial_purchases_status_check ON public.trial_purchases IS
  'TRIALSTUDIO.1 (mig 764) + TRIALHAND.1 (mig 930): awaiting_payment | queued | processing | granted | needs_review | failed | payment_failed | help_requested | handled | expired | refunded. refunded = a paid trial a person refunded and closed by hand; payment_status stays paid and the refund itself is on the order.';

-- Self-check: the rule is there and admits every status the code writes.
DO $$
DECLARE
  d text;
  k text;
BEGIN
  d := pg_get_constraintdef((SELECT oid FROM pg_constraint
        WHERE conrelid = 'public.trial_purchases'::regclass AND conname = 'trial_purchases_status_check'));
  IF d IS NULL THEN
    RAISE EXCEPTION 'mig 930: trial_purchases_status_check missing; nothing was applied';
  END IF;
  FOREACH k IN ARRAY ARRAY['awaiting_payment', 'queued', 'processing', 'granted', 'needs_review', 'failed',
                           'payment_failed', 'help_requested', 'handled', 'expired', 'refunded'] LOOP
    IF d NOT LIKE '%''' || k || '''%' THEN
      RAISE EXCEPTION 'mig 930: trial_purchases_status_check does not admit %: %; nothing was applied', k, d;
    END IF;
  END LOOP;
END $$;

COMMIT;
