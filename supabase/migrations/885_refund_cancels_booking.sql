-- 885 — REFUNDCANCEL.1: a refund remembers whether it cancels the booking.
--
-- A refund of an event entry left the entry confirmed: the place stayed held
-- and the person stayed on the attendee list until staff cancelled it by hand.
-- Richard, 1 Dec 2026: a full refund cancels the upcoming booking; on a
-- partial refund the person refunding chooses; hosts refund their own events.
--
-- The choice is saved here, on the refund row, when the refund is CLAIMED
-- (before any money moves). Three paths can later record that the money went
-- back: the refund route, the Revolut reconcile cron and the Stripe
-- charge.refunded webhook. All three read the choice from this row, so none
-- can forget it.
--
--   cancel_booking   the choice. true = cancel, false = keep, NULL = the
--                    order is not for a booking (or the refund predates this).
--   booking_outcome  what happened, written once by the cascade
--                    (src/lib/order-refund-cascade.js); booking_error says why
--                    when it is 'failed'.
--   actor_type/label who refunded: staff (actor_id = profiles.id) or a host
--                    (actor_id = event_hosts.id, label = the host's name).
--
-- claim_order_refund() gains three arguments with defaults. The four-argument
-- function is DROPPED first: two overloads would make the old four-argument
-- call ambiguous, while one function with defaults keeps the live code's call
-- working until the new code deploys. A resumed refund answers the choice it
-- was FIRST claimed with. finish_order_refund() is unchanged.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.order_refunds
  ADD COLUMN cancel_booking boolean,
  ADD COLUMN booking_outcome text
    CHECK (booking_outcome IN ('cancelled', 'already_cancelled', 'kept', 'not_upcoming', 'team_blocked', 'not_applicable', 'failed')),
  ADD COLUMN booking_error text,
  ADD COLUMN actor_type text NOT NULL DEFAULT 'staff' CHECK (actor_type IN ('staff', 'host')),
  ADD COLUMN actor_label text;

COMMENT ON TABLE public.order_refunds IS
  'REFUNDLEDGER.1 (mig 853): one row per refund of an order. Written by claim_order_refund() and finish_order_refund(); booking_outcome and booking_error (REFUNDCANCEL.1, mig 885) are written once by src/lib/order-refund-cascade.js. Service role only.';

DROP FUNCTION public.claim_order_refund(uuid, integer, text, uuid);

-- Claim a refund. p_amount_cents NULL = the whole remaining balance.
-- Answers jsonb: { ok, code?, refund_id, amount_cents, idempotency_key, is_full, resumed, cancel_booking }.
CREATE FUNCTION public.claim_order_refund(
  p_order_id uuid, p_amount_cents integer, p_reason text, p_actor_id uuid,
  p_cancel_booking boolean DEFAULT NULL, p_actor_type text DEFAULT 'staff', p_actor_label text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  o public.orders%ROWTYPE;
  open_row public.order_refunds%ROWTYPE;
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
    idempotency_key, provider, is_full, actor_id, cancel_booking, actor_type, actor_label)
  VALUES (new_id, p_order_id, o.location_id, amt, COALESCE(o.currency, 'EUR'), p_reason,
    key, o.payment_provider, (done_cents + amt) >= o.amount_cents, p_actor_id,
    p_cancel_booking, COALESCE(p_actor_type, 'staff'), p_actor_label);

  RETURN jsonb_build_object('ok', true, 'resumed', false, 'refund_id', new_id,
    'amount_cents', amt, 'idempotency_key', key, 'is_full', (done_cents + amt) >= o.amount_cents,
    'cancel_booking', p_cancel_booking);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_order_refund(uuid, integer, text, uuid, boolean, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_order_refund(uuid, integer, text, uuid, boolean, text, text) TO service_role;

COMMIT;
