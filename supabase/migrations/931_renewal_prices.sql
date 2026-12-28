-- 931 — RENEWPRICE.1: what a new member pays from their next renewal.
--
-- WHY. un1t.online has no first-month price: a €99 first month is a €99
-- monthly membership whose renewal price a person had to change by hand. The
-- "Change price after first payment" automation (location_automations key
-- renewal_price, off until a manager switches it on) does it through
-- un1t.online's own POST /subscriptions/{id}/price.
--
-- WHAT.
--   (1) un1t_renewal_prices: one row per membership the automation took up, so
--       each member is changed once and a later hand edit is left alone.
--         from_cents   the price at the CRM's first look; null before it.
--         to_cents     the price that stood when the member joined.
--         status       pending | done | refused (it renewed first) | skipped.
--         last_code    why it is not done yet, or why it never will be.
--         needs_alert  managers have still to be told.
--   (2) un1t_write_events admits op and origin 'renewal_price'. Every op and
--       origin of mig 923 is kept.
--
-- GRANTS. service_role only: RLS on, no policy, nothing for anon or
-- authenticated. Staff read it through the Automations page.
--
-- ORDER. Apply BEFORE the RENEWPRICE.1 code deploys. The heartbeat row is mig
-- 932, applied right AFTER it.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.un1t_renewal_prices (
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  un1t_subscription_id text NOT NULL,
  un1t_user_id text,
  product_id text NOT NULL,
  joined_at timestamptz NOT NULL,
  from_cents integer,
  to_cents integer NOT NULL CHECK (to_cents BETWEEN 50 AND 1000000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'refused', 'skipped')),
  last_code text,
  attempts integer NOT NULL DEFAULT 0,
  needs_alert boolean NOT NULL DEFAULT false,
  renews_at timestamptz,
  checked_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, un1t_subscription_id)
);
CREATE INDEX IF NOT EXISTS un1t_renewal_prices_joined ON public.un1t_renewal_prices (location_id, joined_at DESC);

ALTER TABLE public.un1t_renewal_prices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.un1t_renewal_prices FROM anon, authenticated, PUBLIC;
GRANT ALL ON public.un1t_renewal_prices TO service_role;

COMMENT ON TABLE public.un1t_renewal_prices IS
  'RENEWPRICE.1 (mig 931): one row per un1t.online membership whose renewal price the CRM changes, once. A finished row is never opened again. Service role only.';

ALTER TABLE public.un1t_write_events DROP CONSTRAINT IF EXISTS un1t_write_events_op_check;
ALTER TABLE public.un1t_write_events ADD CONSTRAINT un1t_write_events_op_check
  CHECK (op IN ('create_client', 'forgot_password', 'trial', 'book', 'cancel', 'checkout', 'trial_regrant', 'fee_charge', 'move', 'promo_grant', 'comp_credits', 'set_coaches', 'renewal_price'));

ALTER TABLE public.un1t_write_events DROP CONSTRAINT IF EXISTS un1t_write_events_origin_check;
ALTER TABLE public.un1t_write_events ADD CONSTRAINT un1t_write_events_origin_check
  CHECK (origin IN ('staff', 'funnel', 'approval', 'mia', 'test_account', 'web_trial', 'fee_run', 'corp_promo', 'web_offer', 'staff_payment_link', 'roster_sync', 'renewal_price'));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.table_privileges
             WHERE table_schema = 'public' AND table_name = 'un1t_renewal_prices'
               AND grantee IN ('anon', 'authenticated', 'PUBLIC')) THEN
    RAISE EXCEPTION 'mig 931: a client role holds a privilege on un1t_renewal_prices';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.un1t_renewal_prices'::regclass) THEN
    RAISE EXCEPTION 'mig 931: row level security is not on';
  END IF;
END;
$$;

COMMIT;
