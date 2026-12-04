-- 895 STRIPEDISPUTE.1 (applied live as 892_stripe_disputes; renumbered because main took 892) — Stripe disputes (chargebacks) become visible.
--
-- Stripe sends charge.dispute.created / .updated / .closed (and
-- .funds_withdrawn / .funds_reinstated) for charges on connected accounts to
-- POST /api/webhooks/stripe. The route re-reads the dispute from Stripe and
-- upserts one row here, keyed on Stripe's dispute id (du_…). Only a dispute on
-- one of OUR Checkout Sessions is recorded: a host's or a studio's own Stripe
-- account also takes charges the CRM never saw.
--
-- source_type/source_id say which sale the disputed payment belonged to (null
-- when the session matches no ledger row). The host earnings rollup
-- (src/lib/host-revenue.js) reads this table: a dispute whose status means
-- Stripe is holding the money is taken off what the host collected, and put
-- back when the dispute is won.
--
-- Service-role only: no client privilege and no policy (RLS on). Staff are told
-- through the ops alert, and hosts see only a summed figure the server works out.

create table if not exists public.stripe_disputes (
  id uuid primary key default gen_random_uuid(),
  dispute_id text not null unique,
  charge_id text,
  payment_intent_id text,
  checkout_session_id text,
  connected_account_id text,
  location_id uuid references public.locations(id) on delete set null,
  source_type text,
  source_id uuid,
  status text,
  reason text,
  amount_cents integer,
  currency text,
  due_at timestamptz,
  raw jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_stripe_disputes_source on public.stripe_disputes (source_type, source_id);
create index if not exists idx_stripe_disputes_location on public.stripe_disputes (location_id);
create index if not exists idx_stripe_disputes_session on public.stripe_disputes (checkout_session_id);

alter table public.stripe_disputes enable row level security;
revoke all on public.stripe_disputes from anon, authenticated;

comment on table public.stripe_disputes is 'STRIPEDISPUTE.1: one row per Stripe dispute (chargeback or inquiry) on a Checkout Session the CRM created on a connected account. Service role only; written by /api/webhooks/stripe. raw is the dispute object without its evidence and payment method details.';
