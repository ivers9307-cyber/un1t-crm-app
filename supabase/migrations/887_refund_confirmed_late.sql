-- 887 — REFUNDCANCEL.1: a refund recorded by a LATE path says so.
--
-- When a provider's answer to a refund is lost, the refund row stays held and
-- a retry of the same amount resumes it under the same idempotency key. Two
-- late paths can record such a refund first: the Revolut reconcile check, and
-- (new in REFUNDCANCEL.1) the Stripe charge.refunded webhook, within seconds.
-- The row is then no longer open, so the retry the error message asks for
-- would claim a NEW refund under a NEW key and pay out twice.
--
-- The refund core (src/lib/order-refund.js) therefore answers "this already
-- went through" for a retry of a refund a late path recorded. It needs to know
-- which rows those are, reliably:
--
--   order_refunds.confirmed_late_at   set, in the SAME write that completes
--     the row, when finish_order_refund is called with p_late => true (the two
--     late paths). Cleared if the refund route then records the same refund
--     itself: its caller has been told, so the row is an ordinary one again.
--
-- finish_order_refund() gains p_late (default false). The four-argument
-- function is dropped first, as mig 885 did for the claim: one function with a
-- default keeps the live code's four-argument call working.
--
-- Two smaller fixes ride along, both in finish_order_refund:
--   * the refund row is read AFTER the order is locked, not before. Two
--     answers for one refund (the webhook's 'completed' and the route's
--     'unknown') could otherwise pass each other and push a completed row
--     back to held after the order's total already counted it;
--   * a completed row keeps a provider refund id that arrives later (the
--     route finishing after the webhook), instead of dropping it.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.order_refunds ADD COLUMN confirmed_late_at timestamptz;

DROP FUNCTION public.finish_order_refund(uuid, text, text, text);

-- Record the provider's answer. p_status: 'completed' | 'failed' | 'unknown'.
-- p_late: true from a path that learned the outcome after the refund route
-- gave up (the Stripe webhook, the Revolut check).
-- Answers jsonb: { ok, refunded_total_cents, is_full }.
CREATE FUNCTION public.finish_order_refund(
  p_refund_id uuid, p_status text, p_provider_refund_id text, p_error text, p_late boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  r public.order_refunds%ROWTYPE;
  o public.orders%ROWTYPE;
  total bigint;
  v_order_id uuid;
BEGIN
  IF p_status NOT IN ('completed', 'failed', 'unknown') THEN
    RAISE EXCEPTION 'finish_order_refund: bad status %', p_status;
  END IF;
  SELECT order_id INTO v_order_id FROM public.order_refunds WHERE id = p_refund_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found');
  END IF;
  -- Lock the order, THEN read the refund: every writer of this row holds the
  -- same lock, so the row read here is the row as it is.
  SELECT * INTO o FROM public.orders WHERE id = v_order_id FOR UPDATE;
  SELECT * INTO r FROM public.order_refunds WHERE id = p_refund_id;

  IF r.status = 'completed' THEN
    -- Already recorded. Never undone by a later 'failed' or 'unknown'. A
    -- 'completed' from the route (not late) after a late path: keep its
    -- provider id and clear the late mark, since its caller has now been told.
    IF p_status = 'completed' THEN
      UPDATE public.order_refunds
        SET provider_refund_id = COALESCE(p_provider_refund_id, provider_refund_id),
            confirmed_late_at = CASE WHEN COALESCE(p_late, false) THEN confirmed_late_at ELSE NULL END
        WHERE id = p_refund_id;
    END IF;
    RETURN jsonb_build_object('ok', true, 'refunded_total_cents', COALESCE(o.refunded_amount_cents, 0),
      'is_full', o.status = 'refunded');
  END IF;

  UPDATE public.order_refunds
    SET status = p_status,
        provider_refund_id = COALESCE(p_provider_refund_id, provider_refund_id),
        error = p_error,
        finished_at = CASE WHEN p_status = 'unknown' THEN NULL ELSE now() END,
        confirmed_late_at = CASE WHEN p_status = 'completed' AND COALESCE(p_late, false) THEN now() ELSE NULL END
    WHERE id = p_refund_id;

  IF p_status <> 'completed' THEN
    RETURN jsonb_build_object('ok', true, 'refunded_total_cents', COALESCE(o.refunded_amount_cents, 0),
      'is_full', false);
  END IF;

  SELECT COALESCE(sum(amount_cents), 0) INTO total FROM public.order_refunds
    WHERE order_id = r.order_id AND status = 'completed';
  total := GREATEST(total, COALESCE(o.refunded_amount_cents, 0));

  UPDATE public.orders
    SET refunded_amount_cents = total,
        refunded_at = now(),
        status = CASE WHEN total >= amount_cents THEN 'refunded' ELSE status END,
        metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
          'refund_reason', r.reason,
          'refund_actor_id', r.actor_id,
          'refund_provider', r.provider,
          'refund_provider_id', p_provider_refund_id,
          'refund_revolut_id', CASE WHEN r.provider = 'revolut' THEN p_provider_refund_id END),
        updated_at = now()
    WHERE id = r.order_id;

  RETURN jsonb_build_object('ok', true, 'refunded_total_cents', total, 'is_full', total >= o.amount_cents);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.finish_order_refund(uuid, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_order_refund(uuid, text, text, text, boolean) TO service_role;

COMMIT;
