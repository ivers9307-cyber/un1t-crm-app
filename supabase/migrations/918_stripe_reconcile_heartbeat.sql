-- 918 — STRIPERECON.1: heartbeat row for the Stripe Checkout reconcile cron
-- (Vercel, */15 * * * *, src/app/api/cron/stripe-reconcile/route.js).
--
-- The cron is the backstop for a lost Stripe Checkout webhook: it asks Stripe
-- for the state of every Stripe-backed sale still pending 10 minutes to 3
-- days after checkout (a host's event entries and price differences in
-- race_payments, and donations), at most 50 provider calls a tick, and
-- applies it through the Stripe webhook's own helpers
-- (src/lib/stripe-reconcile.js, src/lib/stripe-checkout-settle.js). No schema
-- change: the rotation that keeps a forever-pending checkout from blocking
-- the queue is computed from the clock.
--
-- It stamps at the end of every healthy run, with counts only in last_outcome
-- { candidates, due, checked, over_budget, settled, still_pending,
--   already_settled, not_applied, provider_failed, account_refused, errors,
--   out_of_time,
--   provider_calls, list_failed, by_domain }.
-- A per-row failure (or one failed session read) is a count and does NOT page:
-- the stamp is still taken. STALE means, on every tick for 35 minutes, a
-- candidate list could not be read, or every provider call failed (a revoked
-- STRIPE_SECRET_KEY, a Stripe outage), or the cron stopped firing. A run with
-- nothing due is healthy.
--
-- 900 + 1200 (the revolut-reconcile sizing of mig 773 for a */15 cron): stale
-- at 35 minutes. One missed tick puts the gap between stamps at ~1800 s plus
-- jitter plus the run (maxDuration 300 s), which stays under 2100 s, so it
-- never pages; two missed ticks (~2700 s) do.
--
-- APPLY THIS MIGRATION RIGHT AFTER THE STRIPERECON.1 CODE DEPLOYS, not before
-- (the mig 773, 802, 890, 905, 913 and 916 rule): a row seeded early goes
-- stale and pages for a cron that does not exist yet. It is born healthy
-- (last_ok_at = now()), which leaves 35 minutes before it can page; if the
-- deploy is slower, re-run this insert after it (replaying is safe: it only
-- refreshes the row and re-arms last_ok_at, keeping last_outcome).
--
-- Forward-only and idempotent: ON CONFLICT on the row. No DDL, so no advisor
-- run is needed.
insert into public.cron_heartbeats (name, expected_interval_seconds, grace_seconds, last_ok_at, notes)
values (
  'stripe-reconcile',
  900,
  1200,
  now(),
  'STRIPERECON.1 backstop: settles Stripe Checkout sales (event entries, price differences, donations) whose webhook never landed'
)
on conflict (name) do update
  set last_ok_at = now(),
      expected_interval_seconds = excluded.expected_interval_seconds,
      grace_seconds = excluded.grace_seconds,
      notes = excluded.notes;

do $$
declare e record;
begin
  for e in select * from (values
    ('stripe-reconcile', 900, 1200)
  ) as v(name, interval_s, grace_s) loop
    perform 1 from public.cron_heartbeats h
     where h.name = e.name and h.expected_interval_seconds = e.interval_s and h.grace_seconds = e.grace_s;
    if not found then
      raise exception 'mig 918: cron_heartbeats row % did not end up on % + %', e.name, e.interval_s, e.grace_s;
    end if;
  end loop;
end $$;
