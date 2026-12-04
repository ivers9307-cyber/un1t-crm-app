-- 892 — TRIALPRODUCTS.1: the Glofox plan purchase record.
-- (plan docs/superpowers/plans/2026-12-02-trial-products.md, task 1.)
--
-- NOT APPLIED when this file was written. Applying is a rollout step for
-- Richard's go-ahead; apply it BEFORE the code that depends on it deploys.
--
-- ===========================================================================
-- WHY
-- ===========================================================================
-- An owner will tick which Glofox memberships are trials at a studio, and the
-- morning sales brief must then know who bought one, however it was sold (the
-- desk, the member app, a landing page). Today the CRM keeps only the NAME of
-- a member's current plan on contacts (glofox_membership_plan): not which
-- catalogue membership it is, not when it was bought, and nothing once the
-- member moves to another plan. A name cannot be matched to a ticked product.
--
-- ===========================================================================
-- WHAT
-- ===========================================================================
--   * public.glofox_plan_purchases: one row per membership INSTANCE a member
--     holds at a studio. user_membership_id is Glofox's per-member instance id
--     (member.membership.user_membership_id on the single-member read; the
--     entity id of a MEMBERSHIP_* webhook). glofox_membership_id is the
--     catalogue membership (glofox_memberships.glofox_membership_id; no
--     foreign key, the catalogue may not hold a private one yet). plan_code,
--     plan_name, started_at and expires_at are stored only when a source gave
--     them: a purchase with no readable start keeps started_at NULL.
--     expires_at is the end the purchase had when a source first gave one.
--     cancelled_at is set only by a source that says the instance is
--     cancelled, and cleared by one that says it is not. source is who first
--     recorded the row.
--   * unique (location_id, user_membership_id): the same purchase arriving by
--     webhook and again by a member sync, or a webhook delivered twice, is
--     one row.
--   * contact_id is nullable (a member the CRM has not matched yet) and is a
--     plain foreign key with ON DELETE SET NULL and no trigger on it, the
--     shape class_fees.contact_id has (mig 781). merge_contacts (mig 878)
--     reads the referencing columns from the catalog at call time and
--     re-points this one at the survivor; no unique index holds contact_id,
--     so its dedupe pass deletes nothing here and no fold is needed.
--   * public.record_glofox_plan_purchases(p_rows jsonb) RETURNS jsonb: the one
--     writer. An upsert on the unique key that never replaces a known value
--     with NULL (contact, plan code, plan name, start, expiry), keeps the
--     first source, and stamps updated_at. supabase-js cannot say "keep the
--     stored value when the new one is null" in a plain upsert, so the rule
--     lives here. When the instance's catalogue membership changes, the plan
--     code and plan name are taken from the new record as they are, never
--     kept from the old membership.
--       - expires_at keeps the FIRST value a source gave. Glofox rolls a
--         membership's expiry forward at every renewal; the row records the
--         end the purchase had when it was first seen, never a renewed one.
--       - cancelled_at follows what the record says of the instance, in its
--         optional is_cancelled field (a field of the record, not a column):
--         true keeps the first cancelled_at (the record's own time, else
--         now); false clears it (a reinstated membership); absent or null
--         says nothing, and a cancelled_at on such a record counts as true.
--       - It answers { "written": <rows written>, "inserted": [ { location_id,
--         user_membership_id }, ... ] }: inserted names the instances that
--         did not exist before the call, so the caller looks up a plan code
--         only for a new one and an unchanged instance costs one round trip.
--
-- Closed to every client session: RLS on, no policy, REVOKE ALL from anon and
-- authenticated; the function is service_role only. No audit trigger: the rows
-- are written by the sync and the webhook, never by a person.
--
-- Idempotent: safe to run twice.

CREATE TABLE IF NOT EXISTS public.glofox_plan_purchases (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id          uuid        NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  contact_id           uuid        REFERENCES public.contacts(id) ON DELETE SET NULL,
  glofox_member_id     text        NOT NULL,
  user_membership_id   text        NOT NULL,
  glofox_membership_id text        NOT NULL,
  plan_code            text,
  plan_name            text,
  started_at           timestamptz,
  expires_at           timestamptz,
  cancelled_at         timestamptz,
  source               text        NOT NULL,
  first_seen_at        timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT glofox_plan_purchases_source_check
    CHECK (source IN ('sync', 'webhook')),
  CONSTRAINT glofox_plan_purchases_location_user_membership_key
    UNIQUE (location_id, user_membership_id)
);

CREATE INDEX IF NOT EXISTS glofox_plan_purchases_location_contact_idx
  ON public.glofox_plan_purchases (location_id, contact_id);

CREATE INDEX IF NOT EXISTS glofox_plan_purchases_location_membership_idx
  ON public.glofox_plan_purchases (location_id, glofox_membership_id);

ALTER TABLE public.glofox_plan_purchases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.glofox_plan_purchases FROM anon, authenticated;

COMMENT ON TABLE public.glofox_plan_purchases IS
  'TRIALPRODUCTS.1 (mig 892): one row per Glofox membership instance a member holds at a studio, with the catalogue membership it is and the dates a source gave. Written only by public.record_glofox_plan_purchases (the member sync and the Glofox webhook). Service role only.';

-- ---------------------------------------------------------------------------
-- The one writer.
-- ---------------------------------------------------------------------------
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
           case when r.is_cancelled is true  then coalesce(r.cancelled_at, now())
                when r.is_cancelled is false then null
                else r.cancelled_at end as cancelled_at,
           r.source
      from jsonb_array_elements(p_rows) with ordinality as e(obj, ord)
     cross join lateral jsonb_to_record(e.obj) as r(
             location_id uuid, contact_id uuid, glofox_member_id text, user_membership_id text,
             glofox_membership_id text, plan_code text, plan_name text,
             started_at timestamptz, expires_at timestamptz, cancelled_at timestamptz,
             is_cancelled boolean, source text)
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
            plan_code, plan_name, started_at, expires_at, cancelled_at, source)
    select s.location_id, s.contact_id, s.glofox_member_id, s.user_membership_id, s.glofox_membership_id,
           s.plan_code, s.plan_name, s.started_at, s.expires_at, s.cancelled_at, s.source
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
  'TRIALPRODUCTS.1 (mig 892): upserts Glofox plan purchases on (location_id, user_membership_id). A NULL in the new record never replaces a stored contact, plan code, plan name, start or expiry; the FIRST expiry and the first source are kept; cancelled_at keeps its first time while records say cancelled and is cleared by a record whose is_cancelled is false; updated_at is stamped. Returns jsonb { written, inserted: [{ location_id, user_membership_id }] }, inserted naming the instances that did not exist before. service_role only.';
