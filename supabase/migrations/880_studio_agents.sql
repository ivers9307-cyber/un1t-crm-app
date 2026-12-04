-- 880 — MCPAGENT.1: studio agents (agent accounts) and the service-account flag.
-- (docs/superpowers/specs/2026-11-29-mcp-studio-agents-design.md, piece 1;
--  plan docs/superpowers/plans/2026-11-30-studio-agents-piece-1.md task 1.)
--
-- NOT APPLIED when this file was written. Applying is a rollout step for
-- Richard's go-ahead; apply it BEFORE the code that depends on it deploys.
--
-- ===========================================================================
-- WHY
-- ===========================================================================
-- The business wants agents the CRM itself runs: an agent that works as the
-- studio, not as a person. An agent needs a name history can point at (the
-- author of a draft, the actor of an audit row), a studio, a role and
-- permissions. It must never be listed as staff.
--
-- Nearly every staff list, rota, picker and notification fan-out starts from
-- profile_locations. So the agent gets a profiles row for IDENTITY ONLY and
-- NO profile_locations / profile_organizations row; its studio, role and
-- permission overrides live here, on studio_agents.
--
-- ===========================================================================
-- WHAT
-- ===========================================================================
--   * profiles.is_service_account boolean NOT NULL DEFAULT false, and a CHECK
--     that a service account is never active (it can never sign in; whether
--     the agent is switched on is studio_agents.enabled).
--   * public.studio_agents: one row per agent. One studio, fixed for life and
--     inside the agent's organisation; role limited to staff / reception /
--     head_coach / manager BY THE DATABASE (never owner, never master);
--     permissions jsonb (overrides, the profile_locations.permissions shape);
--     may_read_pay (default false); daily_spend_cap_cents (default 200, read
--     by the runner in piece 2); enabled; soft removal (removed_at), never a
--     delete. At most 5 live agents per studio; a live name is unique per
--     studio, case-insensitively.
--   * private.studio_agents_guard(): the fixed-studio, same-organisation,
--     service-account-only and limit-of-5 rules.
--   * private.refuse_service_account_membership(): no profile_locations or
--     profile_organizations row for a service account, and no profile that
--     holds one can be turned into a service account.
--   * audit_mutation on studio_agents (private.log_mutation, actor from
--     updated_by for a service-role write, as org_settings since mig 733).
--
-- Closed to every client session: RLS on, no policy, REVOKE ALL from anon and
-- authenticated (mig 677 already makes that the default; stated anyway).
-- Written and read only by service-role code.
--
-- column-grant: withheld profiles.is_service_account
--   (profiles is column-granted; no client reads this flag. Server code reads
--   it through the service role.)
--
-- The two trigger functions are SECURITY DEFINER because they must see the
-- profiles / membership rows whatever session fires them: an owner's browser
-- session may insert a profile_locations row under RLS, and an invoker
-- function would then read profiles through that session's policies and
-- could miss the flag. They decide nothing about staff AUTHORITY (they only
-- refuse rows), so tests/rls-active-staff-gate.test.js lists them as such.
--
-- Rollback: DROP the three triggers, the two functions, the table, the CHECK
-- and the column (nothing else references them).
-- ===========================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_service_account boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.profiles.is_service_account IS
  'MCPAGENT.1: true for the identity row of a studio agent (public.studio_agents). Never a person: always inactive, no membership rows, no login.';

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_service_account_inactive;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_service_account_inactive
  CHECK (NOT is_service_account OR active IS FALSE);

CREATE TABLE IF NOT EXISTS public.studio_agents (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id            uuid        NOT NULL UNIQUE REFERENCES public.profiles(id),
  organization_id       uuid        NOT NULL REFERENCES public.organizations(id),
  location_id           uuid        NOT NULL REFERENCES public.locations(id),
  name                  text        NOT NULL,
  role                  text        NOT NULL,
  permissions           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  may_read_pay          boolean     NOT NULL DEFAULT false,
  daily_spend_cap_cents integer     NOT NULL DEFAULT 200,
  enabled               boolean     NOT NULL DEFAULT true,
  created_by            uuid        REFERENCES public.profiles(id),
  updated_by            uuid        REFERENCES public.profiles(id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  removed_at            timestamptz,
  removed_by            uuid        REFERENCES public.profiles(id),
  CONSTRAINT studio_agents_role_check
    CHECK (role IN ('staff', 'reception', 'head_coach', 'manager')),
  CONSTRAINT studio_agents_name_check
    CHECK (char_length(btrim(name)) BETWEEN 2 AND 60),
  CONSTRAINT studio_agents_permissions_object
    CHECK (jsonb_typeof(permissions) = 'object'),
  CONSTRAINT studio_agents_spend_cap_range
    CHECK (daily_spend_cap_cents BETWEEN 0 AND 5000),
  CONSTRAINT studio_agents_removed_is_off
    CHECK (removed_at IS NULL OR enabled IS FALSE)
);

COMMENT ON TABLE public.studio_agents IS
  'MCPAGENT.1: an agent the CRM runs as a studio. Studio, role and permission overrides live here, not on profile_locations, so an agent is absent from every staff list by construction. Service role only.';

CREATE UNIQUE INDEX IF NOT EXISTS studio_agents_live_name
  ON public.studio_agents (location_id, lower(btrim(name)))
  WHERE removed_at IS NULL;

CREATE INDEX IF NOT EXISTS studio_agents_org_idx
  ON public.studio_agents (organization_id)
  WHERE removed_at IS NULL;

ALTER TABLE public.studio_agents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.studio_agents FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- The agent's own rules.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.studio_agents_guard()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
AS $function$
declare
  v_live integer;
begin
  if tg_op = 'UPDATE' then
    if NEW.location_id is distinct from OLD.location_id
       or NEW.organization_id is distinct from OLD.organization_id
       or NEW.profile_id is distinct from OLD.profile_id then
      raise exception 'studio_agents: studio, organisation and profile cannot change'
        using errcode = 'check_violation';
    end if;
    NEW.updated_at := now();
    return NEW;
  end if;

  if not exists (
    select 1 from public.locations l
    where l.id = NEW.location_id and l.organization_id = NEW.organization_id
  ) then
    raise exception 'studio_agents: studio is not in the organisation'
      using errcode = 'check_violation';
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.id = NEW.profile_id and p.is_service_account
  ) then
    raise exception 'studio_agents: profile is not a service account'
      using errcode = 'check_violation';
  end if;

  -- Serialise creations per studio so two concurrent inserts cannot both
  -- count four and both pass.
  perform pg_advisory_xact_lock(hashtext('studio_agents:' || NEW.location_id::text));
  select count(*) into v_live
  from public.studio_agents a
  where a.location_id = NEW.location_id and a.removed_at is null;
  if NEW.removed_at is null and v_live >= 5 then
    raise exception 'studio_agents: limit of 5 live agents per studio'
      using errcode = 'check_violation';
  end if;

  return NEW;
end
$function$;

REVOKE EXECUTE ON FUNCTION private.studio_agents_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS studio_agents_guard ON public.studio_agents;
CREATE TRIGGER studio_agents_guard
  BEFORE INSERT OR UPDATE ON public.studio_agents
  FOR EACH ROW EXECUTE FUNCTION private.studio_agents_guard();

-- ---------------------------------------------------------------------------
-- A service account holds no membership, ever.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.refuse_service_account_membership()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
AS $function$
begin
  if tg_table_name = 'profiles' then
    if NEW.is_service_account and (
      exists (select 1 from public.profile_locations pl where pl.profile_id = NEW.id)
      or exists (select 1 from public.profile_organizations po where po.profile_id = NEW.id)
    ) then
      raise exception 'a service account cannot hold a membership'
        using errcode = 'check_violation';
    end if;
    return NEW;
  end if;

  if exists (
    select 1 from public.profiles p
    where p.id = NEW.profile_id and p.is_service_account
  ) then
    raise exception 'a service account cannot hold a membership'
      using errcode = 'check_violation';
  end if;
  return NEW;
end
$function$;

REVOKE EXECUTE ON FUNCTION private.refuse_service_account_membership() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS refuse_service_account_membership ON public.profile_locations;
CREATE TRIGGER refuse_service_account_membership
  BEFORE INSERT OR UPDATE OF profile_id ON public.profile_locations
  FOR EACH ROW EXECUTE FUNCTION private.refuse_service_account_membership();

DROP TRIGGER IF EXISTS refuse_service_account_membership ON public.profile_organizations;
CREATE TRIGGER refuse_service_account_membership
  BEFORE INSERT OR UPDATE OF profile_id ON public.profile_organizations
  FOR EACH ROW EXECUTE FUNCTION private.refuse_service_account_membership();

DROP TRIGGER IF EXISTS refuse_service_account_membership ON public.profiles;
CREATE TRIGGER refuse_service_account_membership
  BEFORE UPDATE OF is_service_account ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.refuse_service_account_membership();

-- ---------------------------------------------------------------------------
-- Audit: target 'studio_agents/<id>', actor from updated_by for a
-- service-role write (mig 733's arguments).
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS audit_mutation ON public.studio_agents;
CREATE TRIGGER audit_mutation
  AFTER INSERT OR UPDATE OR DELETE ON public.studio_agents
  FOR EACH ROW EXECUTE FUNCTION private.log_mutation('id', 'updated_by');

COMMIT;
