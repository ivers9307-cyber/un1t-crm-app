-- 888 — REFUNDCANCEL.1: a refund carries the id of the request that asked for
-- it, and the claim itself answers a repeat "already done".
--
-- A refund that went through but whose answer never reached the person (a
-- dropped connection, a function timeout, a provider that answered late) gets
-- retried. Until now the retry was safe only while the refund row was still
-- open. Once the row is completed — by the route itself, or by a late path
-- (the Stripe webhook, the Revolut check) — the same amount asked again was a
-- NEW refund under a NEW key: a second payout.
--
-- Mig 887 marked late-recorded rows, and the refund core looked for one
-- BEFORE claiming. That is a check made in one call and acted on in another:
-- a late path finishing the row between the two still slipped through. And it
-- did not cover a refund the route completed normally whose answer was lost.
--
-- Now, inside claim_order_refund, under the order lock:
--
--   1. order_refunds.client_request_id is the id of the request (the refund
--      form mints one each time it opens, and a new one when the amount
--      changes). A claim carrying the request id of a COMPLETED refund of the
--      same amount answers { ok, already_confirmed: true } with that refund,
--      and claims nothing. A request id whose attempt FAILED claims afresh.
--   2. With no such row, an open refund is resumed or blocks, as before.
--   3. With no open refund: a completed refund of the same amount that a late
--      path recorded (confirmed_late_at) in the last 24 hours answers
--      already_confirmed too, whatever the request id (a retry after a page
--      reload has a new one). This is the check the core used to make before
--      the claim; here it cannot be raced.
--   4. Otherwise a new refund is claimed, as before, with the request id.
--
-- An already_confirmed answer moves no money: the core returns it to the
-- screen as "this refund had already gone through".
--
-- p_request_id has a default, and the seven-argument function is dropped
-- first, so the four- and seven-argument calls of the code live today keep
-- working (as migs 885 and 887 did).

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.order_refunds ADD COLUMN client_request_id text
  CHECK (client_request_id IS NULL OR length(client_request_id) BETWEEN 8 AND 100);
CREATE INDEX order_refunds_request_idx ON public.order_refunds (order_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

DROP FUNCTION public.claim_order_refund(uuid, integer, text, uuid, boolean, text, text);

-- Claim a refund. p_amount_cents NULL = the whole remaining balance.
-- Answers jsonb: { ok, code?, refund_id, amount_cents, idempotency_key, is_full,
--   resumed, cancel_booking } or { ok, already_confirmed: true, refund_id,
--   amount_cents, finished_at, booking_outcome, booking_error }.
CREATE FUNCTION public.claim_order_refund(
  p_order_id uuid, p_amount_cents integer, p_reason text, p_actor_id uuid,
  p_cancel_booking boolean DEFAULT NULL, p_actor_type text DEFAULT 'staff', p_actor_label text DEFAULT NULL,
  p_request_id text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  o public.orders%ROWTYPE;
  open_row public.order_refunds%ROWTYPE;
  done_row public.order_refunds%ROWTYPE;
  done_cents bigint;
  remaining bigint;
  amt integer;
  new_id uuid := gen_random_uuid();
  key text;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found');
  END IF;

  -- 1. The same request again, after it completed: nothing more to do.
  IF p_request_id IS NOT NULL THEN
    SELECT * INTO done_row FROM public.order_refunds
      WHERE order_id = p_order_id AND client_request_id = p_request_id AND status = 'completed'
        AND (p_amount_cents IS NULL OR amount_cents = p_amount_cents)
      ORDER BY finished_at DESC NULLS LAST
      LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('ok', true, 'already_confirmed', true, 'refund_id', done_row.id,
        'amount_cents', done_row.amount_cents, 'finished_at', done_row.finished_at,
        'booking_outcome', done_row.booking_outcome, 'booking_error', done_row.booking_error);
    END IF;
  END IF;

  -- 2. An open refund: resume the same amount, block any other.
  SELECT * INTO open_row FROM public.order_refunds
    WHERE order_id = p_order_id AND status IN ('requested', 'unknown')
    LIMIT 1;
  IF FOUND THEN
    -- A refund held longer than the providers keep an idempotency key (Stripe
    -- 24 hours) is never sent again: the key may have expired, so a resend
    -- could pay out a second time. Staff check the provider and settle it.
    IF open_row.created_at < now() - interval '20 hours' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'refund_needs_check',
        'amount_cents', open_row.amount_cents, 'refund_id', open_row.id);
    END IF;
    IF p_amount_cents IS NULL OR p_amount_cents = open_row.amount_cents THEN
      -- The choice it was FIRST claimed with, never this call's.
      RETURN jsonb_build_object('ok', true, 'resumed', true, 'refund_id', open_row.id,
        'amount_cents', open_row.amount_cents, 'idempotency_key', open_row.idempotency_key,
        'is_full', open_row.is_full, 'cancel_booking', open_row.cancel_booking);
    END IF;
    RETURN jsonb_build_object('ok', false, 'code', 'refund_in_progress',
      'amount_cents', open_row.amount_cents, 'refund_id', open_row.id);
  END IF;

  -- 3. A refund of this amount that a late path recorded a moment ago IS the
  -- refund being retried (the person was told to retry the same amount).
  IF p_amount_cents IS NOT NULL THEN
    SELECT * INTO done_row FROM public.order_refunds
      WHERE order_id = p_order_id AND status = 'completed' AND amount_cents = p_amount_cents
        AND confirmed_late_at IS NOT NULL AND finished_at >= now() - interval '24 hours'
      ORDER BY finished_at DESC
      LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('ok', true, 'already_confirmed', true, 'refund_id', done_row.id,
        'amount_cents', done_row.amount_cents, 'finished_at', done_row.finished_at,
        'booking_outcome', done_row.booking_outcome, 'booking_error', done_row.booking_error);
    END IF;
  END IF;

  IF o.status <> 'completed' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_status', 'status', o.status);
  END IF;

  -- What has gone back: completed refunds, or the order's own total if a
  -- refund was made outside this ledger (the Stripe dashboard) and synced.
  SELECT COALESCE(sum(amount_cents), 0) INTO done_cents FROM public.order_refunds
    WHERE order_id = p_order_id AND status = 'completed';
  done_cents := GREATEST(done_cents, COALESCE(o.refunded_amount_cents, 0));
  remaining := o.amount_cents - done_cents;
  IF remaining <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'already_refunded');
  END IF;
  amt := COALESCE(p_amount_cents, remaining::integer);
  IF amt <= 0 OR amt > remaining THEN
    RETURN jsonb_build_object('ok', false, 'code', 'refund_exceeds_order', 'remaining_cents', remaining);
  END IF;

  key := 'refund:' || p_order_id || ':' || new_id;
  INSERT INTO public.order_refunds (id, order_id, location_id, amount_cents, currency, reason,
    idempotency_key, provider, is_full, actor_id, cancel_booking, actor_type, actor_label, client_request_id)
  VALUES (new_id, p_order_id, o.location_id, amt, COALESCE(o.currency, 'EUR'), p_reason,
    key, o.payment_provider, (done_cents + amt) >= o.amount_cents, p_actor_id,
    p_cancel_booking, COALESCE(p_actor_type, 'staff'), p_actor_label, p_request_id);

  RETURN jsonb_build_object('ok', true, 'resumed', false, 'refund_id', new_id,
    'amount_cents', amt, 'idempotency_key', key, 'is_full', (done_cents + amt) >= o.amount_cents,
    'cancel_booking', p_cancel_booking);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_order_refund(uuid, integer, text, uuid, boolean, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_order_refund(uuid, integer, text, uuid, boolean, text, text, text) TO service_role;

COMMIT;
