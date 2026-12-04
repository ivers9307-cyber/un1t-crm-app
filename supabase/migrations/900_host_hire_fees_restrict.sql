-- 900 — HIREFEE.2: a venue hire fee row never goes with its event or host.
-- (follow-up to migrations 893 and 896.)
--
-- NOT APPLIED when this file was written. ORDER: apply it AFTER the HIREFEE.2
-- code is deployed. The new delete routes remove an event's or host's fee
-- rows that record nothing themselves before deleting the parent, so they
-- work with either key, and they map the key's 23503 to a 409. The old routes
-- rely on the cascade and map only HF001: with this applied first, deleting
-- an event or host that has a pending or skipped fee row would surface the
-- 23503 as a 500 until the new code is live.
--
-- ===========================================================================
-- WHY
-- ===========================================================================
-- Migration 893 made host_hire_fees.race_event_id and host_id ON DELETE
-- CASCADE; migration 896 added a trigger that refuses deleting a row that
-- records money (SQLSTATE HF001), which fails the whole cascade. A cascade
-- still silently took pending and skipped rows. With RESTRICT nothing ever
-- removes a fee row as a side effect: the delete routes remove the rows that
-- record nothing (pending or skipped, never attempted, no PaymentIntent)
-- explicitly, and a parent that still has any fee row cannot be deleted
-- (SQLSTATE 23503, which the routes answer with the same 409 as HF001).
--
-- ===========================================================================
-- WHAT
-- ===========================================================================
--   * host_hire_fees_race_event_id_fkey -> race_events(id) ON DELETE RESTRICT
--   * host_hire_fees_host_id_fkey       -> event_hosts(id) ON DELETE RESTRICT
--     (the names Postgres gave 893's inline REFERENCES; dropped if present,
--     then added again with the same name.)
--   * venue_location_id stays ON DELETE SET NULL. Trigger 896 stays.
--
-- Consequence beyond the routes: deleting a studio (locations cascades to
-- race_events) or an organisation (cascades to event_hosts) is now refused
-- while any fee row hangs off one of its events or hosts. No route deletes
-- either; a person doing it by hand removes or keeps the fee rows first.
--
-- GRANTS: none. This migration changes no privilege (event_hosts was closed
-- to client sessions by migration 899).
--
-- LOCKS: ADD FOREIGN KEY takes SHARE ROW EXCLUSIVE on host_hire_fees,
-- race_events and event_hosts and checks every fee row; all three are small.
-- lock_timeout 5s so a stuck session fails the migration rather than queueing
-- every read.
--
-- Forward-only. Idempotent: safe to run twice. Rollback: the same statements
-- with ON DELETE CASCADE.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.host_hire_fees
  DROP CONSTRAINT IF EXISTS host_hire_fees_race_event_id_fkey,
  ADD CONSTRAINT host_hire_fees_race_event_id_fkey
    FOREIGN KEY (race_event_id) REFERENCES public.race_events(id) ON DELETE RESTRICT;

ALTER TABLE public.host_hire_fees
  DROP CONSTRAINT IF EXISTS host_hire_fees_host_id_fkey,
  ADD CONSTRAINT host_hire_fees_host_id_fkey
    FOREIGN KEY (host_id) REFERENCES public.event_hosts(id) ON DELETE RESTRICT;

COMMIT;
