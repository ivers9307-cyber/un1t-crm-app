-- 917 INCPLAN.1 — incentive plans: who is on one, the terms that applied from
-- a date, the hand-entered inputs, and each month's result.
--
-- (docs: the incentive plans dashboard design and build plan, stage 1.)
--
--   incentive_plans          one plan per person while active (partial unique),
--                            for one or more studios of one organisation.
--   incentive_plan_versions  the terms in force from a date; a change adds a
--                            version, it never rewrites an earlier month.
--   incentive_inputs         append-only hand-entered figures. There is no
--                            update path in code: the latest row per
--                            (plan_id, kind, location_id, period) wins.
--   incentive_month_results  a month's figures, provisional until locked.
--
-- Member counts are not stored here: they are read from member_days and
-- member_changes (mig 912).
--
-- Service role only: RLS on, no policy, every client privilege revoked. The
-- plans and results are pay information; no client session reads them.
-- Audited with private.log_mutation (mig 733's arguments) on plans, versions
-- and month results only. None of those three has a location_id column, so
-- their audit rows carry no studio and are read by masters only. incentive_inputs
-- is NOT audited: it has a location_id, so log_mutation would stamp its audit
-- rows with that studio and /api/admin/audit-log would show a plan's entered
-- figures to an owner of one studio the plan covers. It is append-only and
-- every row carries entered_by and entered_at, so it is its own audit trail.

BEGIN;

CREATE TABLE IF NOT EXISTS public.incentive_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id),
  location_ids uuid[] NOT NULL CHECK (cardinality(location_ids) >= 1),
  role_label text NOT NULL,
  starts_on date NOT NULL,
  ends_on date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_incentive_plans_active_profile
  ON public.incentive_plans (profile_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_incentive_plans_org
  ON public.incentive_plans (organization_id);

CREATE TABLE IF NOT EXISTS public.incentive_plan_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.incentive_plans(id) ON DELETE CASCADE,
  effective_from date NOT NULL,
  terms jsonb NOT NULL,
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_id, effective_from)
);

CREATE TABLE IF NOT EXISTS public.incentive_inputs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.incentive_plans(id) ON DELETE CASCADE,
  kind text NOT NULL,
  location_id uuid REFERENCES public.locations(id),
  period text NOT NULL,
  value jsonb NOT NULL,
  reason text,
  entered_by uuid NOT NULL REFERENCES public.profiles(id),
  entered_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_incentive_inputs_lookup
  ON public.incentive_inputs (plan_id, kind, period, entered_at DESC);

CREATE TABLE IF NOT EXISTS public.incentive_month_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.incentive_plans(id) ON DELETE CASCADE,
  month date NOT NULL CHECK (month = date_trunc('month', month)::date),
  status text NOT NULL DEFAULT 'provisional' CHECK (status IN ('provisional', 'locked')),
  figures jsonb NOT NULL,
  tier int,
  locked_by uuid REFERENCES public.profiles(id),
  locked_at timestamptz,
  reopen_reason text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_id, month)
);

-- Closed to every client session.
ALTER TABLE public.incentive_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incentive_plan_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incentive_inputs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incentive_month_results ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.incentive_plans FROM anon, authenticated, PUBLIC;
REVOKE ALL ON public.incentive_plan_versions FROM anon, authenticated, PUBLIC;
REVOKE ALL ON public.incentive_inputs FROM anon, authenticated, PUBLIC;
REVOKE ALL ON public.incentive_month_results FROM anon, authenticated, PUBLIC;

COMMENT ON TABLE public.incentive_plans IS 'INCPLAN.1: a staff member''s incentive plan (one active per person). Service role only.';
COMMENT ON TABLE public.incentive_plan_versions IS 'INCPLAN.1: the terms in force from effective_from. Service role only.';
COMMENT ON TABLE public.incentive_inputs IS 'INCPLAN.1: append-only hand-entered figures; the latest row per (plan, kind, location, period) wins. Service role only.';
COMMENT ON TABLE public.incentive_month_results IS 'INCPLAN.1: a plan''s month, provisional until locked. Service role only.';

-- Audit, for the tables a person edits. Actor from the named column for a
-- service-role write (mig 733's arguments).
DROP TRIGGER IF EXISTS audit_mutation ON public.incentive_plans;
CREATE TRIGGER audit_mutation
  AFTER INSERT OR UPDATE OR DELETE ON public.incentive_plans
  FOR EACH ROW EXECUTE FUNCTION private.log_mutation('id', 'created_by');

DROP TRIGGER IF EXISTS audit_mutation ON public.incentive_plan_versions;
CREATE TRIGGER audit_mutation
  AFTER INSERT OR UPDATE OR DELETE ON public.incentive_plan_versions
  FOR EACH ROW EXECUTE FUNCTION private.log_mutation('id', 'created_by');

DROP TRIGGER IF EXISTS audit_mutation ON public.incentive_month_results;
CREATE TRIGGER audit_mutation
  AFTER INSERT OR UPDATE OR DELETE ON public.incentive_month_results
  FOR EACH ROW EXECUTE FUNCTION private.log_mutation('id', 'locked_by');

COMMIT;
