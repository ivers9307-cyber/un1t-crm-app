-- 911 — RETAIN.1: keep the date Glofox says a membership ends.
-- (plan docs/superpowers/plans/2026-12-11-retention-radar-record-and-replay.md, task 1.)
--
-- NOT APPLIED when this file was written. Applying is a rollout step for
-- Richard's go-ahead; apply it BEFORE the code that sends the new fields
-- deploys. Until then the function below is the one mig 892 made, and a record
-- that carries no contract_end_known behaves exactly as it does today.
--
-- WHY
-- Every Glofox membership webhook says in Payload.contract.end_date when a
-- live membership is due to end. Nothing stores it, and glofox_webhook_events
-- is purged after 90 days. The retention radar needs "this member leaves on
-- date X" for as long as the membership lasts.
--
-- WHAT
--   * glofox_plan_purchases.contract_end_at timestamptz and
--     glofox_plan_purchases.contract_end_seen_at timestamptz, both nullable.
--   * The said-nothing versus said-none rule:
--       - contract_end_seen_at NULL: no event has ever been read for this
--         membership. The end is UNKNOWN.
--       - contract_end_seen_at set and contract_end_at NULL: Glofox said there
--         is no end date.
--       - both set: Glofox said the membership ends then.
--     A record names which it is with a new field, contract_end_known
--     (boolean): true means the record SAID something, and the row takes the
--     record's contract_end_at (null included) and contract_end_seen_at =
--     now(); false, null or absent means it said nothing, and both columns
--     keep what is stored. The member read always says nothing; an event with
--     no contract object, or a date outside 2000 to 2100, says nothing.
--   * public.record_glofox_plan_purchases(p_rows jsonb) is replaced with mig
--     892's body plus those two record fields and the two columns above. Its
--     signature, return shape ({ written, inserted }), SECURITY INVOKER, empty
--     search_path, grants (service_role only) and every rule of 892 are kept.
--
-- The table stays closed to every client session (RLS on, no policy, REVOKE
-- ALL from anon and authenticated, mig 892); the new columns need no grant.
-- No merge_contacts fold is needed: nothing here touches contact_id, and no
-- unique index holds it.
--
-- ROLLBACK (forward-only; this is the reverse, not applied):
--   re-run the function in mig 892 (CREATE OR REPLACE), then
--   ALTER TABLE public.glofox_plan_purchases
--     DROP COLUMN IF EXISTS contract_end_at, DROP COLUMN IF EXISTS contract_end_seen_at;
--
-- Idempotent: safe to run twice.

ALTER TABLE public.glofox_plan_purchases
  ADD COLUMN IF NOT EXISTS contract_end_at timestamptz,
  ADD COLUMN IF NOT EXISTS contract_end_seen_at timestamptz;

COMMENT ON COLUMN public.glofox_plan_purchases.contract_end_at IS
  'RETAIN.1 (mig 911): when Glofox said the membership ends (Payload.contract.end_date). NULL with contract_end_seen_at set means Glofox said there is no end date.';
COMMENT ON COLUMN public.glofox_plan_purchases.contract_end_seen_at IS
  'RETAIN.1 (mig 911): when a membership event last said something about the contract. NULL means no event has been read for this membership: the end is unknown.';

CREATE OR REPLACE FUNCTION public.record_glofox_plan_purchases(p_rows jsonb)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = ''
AS $$
declare
  v_result jsonb;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'record_glofox_plan_purchases: p_rows must be a JSON array';
  end if;

  -- A reinstated membership: the record (the last one given for the instance)
  -- says it is NOT cancelled, so a stored cancellation is cleared. Its own
  -- statement, before the upsert: ON CONFLICT sees only the table's columns,
  -- and "not cancelled" is not one of them.
  update public.glofox_plan_purchases as t
     set cancelled_at = null,
         updated_at   = now()
    from (
          select distinct on (r.location_id, r.user_membership_id)
                 r.location_id, r.user_membership_id, r.is_cancelled
            from jsonb_array_elements(p_rows) with ordinality as e(obj, ord)
           cross join lateral jsonb_to_record(e.obj) as r(
                   location_id uuid, user_membership_id text, is_cancelled boolean)
           order by r.location_id, r.user_membership_id, e.ord desc
         ) as s
   where t.location_id = s.location_id
     and t.user_membership_id = s.user_membership_id
     and s.is_cancelled is false
     and t.cancelled_at is not null;

  with src as materialized (
    -- One row per key in a call (the last one given), so a batch that names an
    -- instance twice cannot make the upsert touch a row twice.
    select distinct on (r.location_id, r.user_membership_id)
           r.location_id, r.contact_id, r.glofox_member_id, r.user_membership_id, r.glofox_membership_id,
           r.plan_code, r.plan_name, r.started_at, r.expires_at,
           r.contract_end_at, coalesce(r.contract_end_known, false) as contract_end_known,
           case when r.is_cancelled is true  then coalesce(r.cancelled_at, now())
                when r.is_cancelled is false then null
                else r.cancelled_at end as cancelled_at,
           r.source
      from jsonb_array_elements(p_rows) with ordinality as e(obj, ord)
     cross join lateral jsonb_to_record(e.obj) as r(
             location_id uuid, contact_id uuid, glofox_member_id text, user_membership_id text,
             glofox_membership_id text, plan_code text, plan_name text,
             started_at timestamptz, expires_at timestamptz, cancelled_at timestamptz,
             is_cancelled boolean, source text,
             contract_end_at timestamptz, contract_end_known boolean)
     order by r.location_id, r.user_membership_id, e.ord desc
  ),
  -- The instances already stored. Every part of one statement reads the same
  -- snapshot, so this never sees a row the upsert below inserts.
  existing as materialized (
    select t.location_id, t.user_membership_id
      from public.glofox_plan_purchases as t
      join src as s
        on s.location_id = t.location_id and s.user_membership_id = t.user_membership_id
  ),
  up as (
    insert into public.glofox_plan_purchases as t
           (location_id, contact_id, glofox_member_id, user_membership_id, glofox_membership_id,
            plan_code, plan_name, started_at, expires_at, cancelled_at, source,
            contract_end_at, contract_end_seen_at)
    select s.location_id, s.contact_id, s.glofox_member_id, s.user_membership_id, s.glofox_membership_id,
           s.plan_code, s.plan_name, s.started_at, s.expires_at, s.cancelled_at, s.source,
           case when s.contract_end_known then s.contract_end_at else null end,
           case when s.contract_end_known then now() else null end
      from src as s
    on conflict (location_id, user_membership_id) do update
       set contact_id           = coalesce(excluded.contact_id, t.contact_id),
           glofox_member_id     = excluded.glofox_member_id,
           glofox_membership_id = excluded.glofox_membership_id,
           plan_code            = case when excluded.glofox_membership_id is distinct from t.glofox_membership_id
                                       then excluded.plan_code
                                       else coalesce(excluded.plan_code, t.plan_code) end,
           plan_name            = case when excluded.glofox_membership_id is distinct from t.glofox_membership_id
                                       then excluded.plan_name
                                       else coalesce(excluded.plan_name, t.plan_name) end,
           started_at           = coalesce(excluded.started_at, t.started_at),
           -- The FIRST expiry is kept: a renewal's later one never replaces it.
           expires_at           = coalesce(t.expires_at, excluded.expires_at),
           -- The first cancellation time is kept (a "not cancelled" record
           -- cleared it above and carries none).
           cancelled_at         = coalesce(t.cancelled_at, excluded.cancelled_at),
           -- A record that SAID something about the contract (contract_end_known:
           -- excluded.contract_end_seen_at is set) replaces both fields, a null
           -- date included ("Glofox says no end date"). A record that said
           -- nothing leaves both as stored.
           contract_end_at      = case when excluded.contract_end_seen_at is not null
                                       then excluded.contract_end_at else t.contract_end_at end,
           contract_end_seen_at = coalesce(excluded.contract_end_seen_at, t.contract_end_seen_at),
           updated_at           = now()
    returning t.location_id, t.user_membership_id
  )
  select jsonb_build_object(
           'written', (select count(*) from up),
           'inserted', coalesce((
             select jsonb_agg(jsonb_build_object('location_id', u.location_id, 'user_membership_id', u.user_membership_id)
                              order by u.location_id, u.user_membership_id)
               from up as u
              where not exists (
                      select 1 from existing as x
                       where x.location_id = u.location_id and x.user_membership_id = u.user_membership_id)
           ), '[]'::jsonb))
    into v_result;

  return v_result;
end
$$;

REVOKE EXECUTE ON FUNCTION public.record_glofox_plan_purchases(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_glofox_plan_purchases(jsonb) TO service_role;

COMMENT ON FUNCTION public.record_glofox_plan_purchases(jsonb) IS
  'TRIALPRODUCTS.1 (mig 892), RETAIN.1 (mig 911): upserts Glofox plan purchases on (location_id, user_membership_id). A NULL in the new record never replaces a stored contact, plan code, plan name, start or expiry; the FIRST expiry and the first source are kept; cancelled_at keeps its first time while records say cancelled and is cleared by a record whose is_cancelled is false; a record whose contract_end_known is true replaces contract_end_at (null included) and stamps contract_end_seen_at, any other record leaves both as stored; updated_at is stamped. Returns jsonb { written, inserted: [{ location_id, user_membership_id }] }, inserted naming the instances that did not exist before. service_role only.';
