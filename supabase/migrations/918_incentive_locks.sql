-- 918 INCPLAN.3 — incentive plans: quarter results and the lock functions.
--
-- A quarter has its own table, not a column on the month row: a quarter locks
-- after its three months, on different figures (the quarterly inputs and the
-- quarter's own total), and it reopens on its own. Month results also gain
-- `pay`, the month's pay lines, written when the month locks.
--
-- lock_incentive_period and reopen_incentive_period are one transaction each:
-- every row of the period is written or none is. A lock takes existing target
-- rows FOR UPDATE and refuses when one is already locked. Where no row exists
-- yet FOR UPDATE locks nothing, so the upsert itself is guarded: its DO UPDATE
-- only touches a row that is not locked, and a row count short of the request
-- raises 'already locked' and rolls everything back. Called only by
-- service-role routes.
--
-- updated_by is the actor of the last write (lock or reopen) and is what the
-- audit trigger reads; locked_by/locked_at stay as the lock history.
--
-- Service role only: RLS on, no policy, every client privilege revoked.
-- Audited with private.log_mutation like incentive_month_results (mig 917);
-- the table has no location_id, so its audit rows are read by masters only.

BEGIN;

ALTER TABLE public.incentive_month_results
  ADD COLUMN IF NOT EXISTS pay jsonb,
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES public.profiles(id);

CREATE TABLE IF NOT EXISTS public.incentive_quarter_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.incentive_plans(id) ON DELETE CASCADE,
  quarter text NOT NULL CHECK (quarter ~ '^\d{4}-Q[1-4]$'),
  status text NOT NULL DEFAULT 'provisional' CHECK (status IN ('provisional', 'locked')),
  figures jsonb NOT NULL,
  total numeric,
  locked_by uuid REFERENCES public.profiles(id),
  locked_at timestamptz,
  reopen_reason text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.profiles(id),
  UNIQUE (plan_id, quarter)
);

ALTER TABLE public.incentive_quarter_results ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.incentive_quarter_results FROM anon, authenticated, PUBLIC;

COMMENT ON TABLE public.incentive_quarter_results IS 'INCPLAN.3: a plan''s quarter, provisional until locked. Service role only.';

DROP TRIGGER IF EXISTS audit_mutation ON public.incentive_quarter_results;
CREATE TRIGGER audit_mutation
  AFTER INSERT OR UPDATE OR DELETE ON public.incentive_quarter_results
  FOR EACH ROW EXECUTE FUNCTION private.log_mutation('id', 'updated_by');

-- mig 917 audited month results by locked_by; the reopener must be named too.
DROP TRIGGER IF EXISTS audit_mutation ON public.incentive_month_results;
CREATE TRIGGER audit_mutation
  AFTER INSERT OR UPDATE OR DELETE ON public.incentive_month_results
  FOR EACH ROW EXECUTE FUNCTION private.log_mutation('id', 'updated_by');

-- p_rows: [{ plan_id, figures, tier?, pay?, total? }]. Returns the row count.
-- p_read_at: when the caller read the entered figures it built p_rows from (at or before the read).
-- A figure entered for any of the plans since then would be left out of the lock without a word,
-- so the lock refuses ('figures changed') and the caller reads again.
CREATE OR REPLACE FUNCTION public.lock_incentive_period(
  p_kind text, p_period text, p_rows jsonb, p_by uuid, p_read_at timestamptz
) RETURNS int
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_month date;
  v_count int;
  v_locked int;
  v_n int;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('month', 'quarter') THEN
    RAISE EXCEPTION 'invalid kind: %', p_kind;
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'rows must be an array';
  END IF;

  SELECT count(*), count(DISTINCT i.plan_id) INTO v_count, v_n
    FROM jsonb_to_recordset(p_rows) AS i(plan_id uuid, figures jsonb, tier int, pay jsonb, total numeric);
  IF v_count = 0 THEN
    RAISE EXCEPTION 'no plans';
  END IF;
  IF v_count <> v_n THEN
    RAISE EXCEPTION 'duplicate plan_id';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_rows) AS i(plan_id uuid, figures jsonb, tier int, pay jsonb, total numeric) WHERE plan_id IS NULL OR figures IS NULL) THEN
    RAISE EXCEPTION 'every row needs plan_id and figures';
  END IF;
  IF p_read_at IS NULL THEN
    RAISE EXCEPTION 'read time is required';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.incentive_inputs ii
    WHERE ii.plan_id IN (SELECT x.plan_id FROM jsonb_to_recordset(p_rows) AS x(plan_id uuid))
      AND ii.entered_at >= p_read_at
  ) THEN
    RAISE EXCEPTION 'figures changed';
  END IF;

  IF p_kind = 'month' THEN
    v_month := p_period::date;
    IF v_month <> date_trunc('month', v_month)::date THEN
      RAISE EXCEPTION 'period must be the first of a month';
    END IF;
    PERFORM 1 FROM public.incentive_month_results m
      WHERE m.month = v_month AND m.plan_id IN (SELECT x.plan_id FROM jsonb_to_recordset(p_rows) AS x(plan_id uuid))
      ORDER BY m.id FOR UPDATE;
    SELECT count(*) INTO v_locked FROM public.incentive_month_results m
      WHERE m.month = v_month AND m.status = 'locked'
        AND m.plan_id IN (SELECT x.plan_id FROM jsonb_to_recordset(p_rows) AS x(plan_id uuid));
    IF v_locked > 0 THEN
      RAISE EXCEPTION 'already locked';
    END IF;
    INSERT INTO public.incentive_month_results
      (plan_id, month, status, figures, tier, pay, locked_by, locked_at, reopen_reason, updated_at, updated_by)
    SELECT i.plan_id, v_month, 'locked', i.figures, i.tier, i.pay, p_by, now(), NULL, now(), p_by
    FROM jsonb_to_recordset(p_rows) AS i(plan_id uuid, figures jsonb, tier int, pay jsonb, total numeric)
    ON CONFLICT (plan_id, month) DO UPDATE SET
      status = 'locked', figures = EXCLUDED.figures, tier = EXCLUDED.tier, pay = EXCLUDED.pay,
      locked_by = EXCLUDED.locked_by, locked_at = EXCLUDED.locked_at,
      reopen_reason = NULL, updated_at = now(), updated_by = EXCLUDED.updated_by
    WHERE public.incentive_month_results.status <> 'locked';
  ELSE
    PERFORM 1 FROM public.incentive_quarter_results q
      WHERE q.quarter = p_period AND q.plan_id IN (SELECT x.plan_id FROM jsonb_to_recordset(p_rows) AS x(plan_id uuid))
      ORDER BY q.id FOR UPDATE;
    SELECT count(*) INTO v_locked FROM public.incentive_quarter_results q
      WHERE q.quarter = p_period AND q.status = 'locked'
        AND q.plan_id IN (SELECT x.plan_id FROM jsonb_to_recordset(p_rows) AS x(plan_id uuid));
    IF v_locked > 0 THEN
      RAISE EXCEPTION 'already locked';
    END IF;
    INSERT INTO public.incentive_quarter_results
      (plan_id, quarter, status, figures, total, locked_by, locked_at, reopen_reason, updated_at, updated_by)
    SELECT i.plan_id, p_period, 'locked', i.figures, i.total, p_by, now(), NULL, now(), p_by
    FROM jsonb_to_recordset(p_rows) AS i(plan_id uuid, figures jsonb, tier int, pay jsonb, total numeric)
    ON CONFLICT (plan_id, quarter) DO UPDATE SET
      status = 'locked', figures = EXCLUDED.figures, total = EXCLUDED.total,
      locked_by = EXCLUDED.locked_by, locked_at = EXCLUDED.locked_at,
      reopen_reason = NULL, updated_at = now(), updated_by = EXCLUDED.updated_by
    WHERE public.incentive_quarter_results.status <> 'locked';
  END IF;

  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> v_count THEN
    RAISE EXCEPTION 'already locked';
  END IF;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.reopen_incentive_period(
  p_kind text, p_period text, p_plan_ids uuid[], p_reason text, p_by uuid
) RETURNS int
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_month date;
  v_want int;
  v_got int;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('month', 'quarter') THEN
    RAISE EXCEPTION 'invalid kind: %', p_kind;
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'a reason is required';
  END IF;
  SELECT count(DISTINCT x) INTO v_want FROM unnest(coalesce(p_plan_ids, '{}'::uuid[])) AS x;
  IF v_want = 0 THEN
    RAISE EXCEPTION 'no plans';
  END IF;

  IF p_kind = 'month' THEN
    v_month := p_period::date;
    IF v_month <> date_trunc('month', v_month)::date THEN
      RAISE EXCEPTION 'period must be the first of a month';
    END IF;
    PERFORM 1 FROM public.incentive_month_results m
      WHERE m.month = v_month AND m.plan_id = ANY (p_plan_ids) ORDER BY m.id FOR UPDATE;
    UPDATE public.incentive_month_results m
      SET status = 'provisional', reopen_reason = btrim(p_reason), updated_at = now(), updated_by = p_by
      WHERE m.month = v_month AND m.status = 'locked' AND m.plan_id = ANY (p_plan_ids);
  ELSE
    PERFORM 1 FROM public.incentive_quarter_results q
      WHERE q.quarter = p_period AND q.plan_id = ANY (p_plan_ids) ORDER BY q.id FOR UPDATE;
    UPDATE public.incentive_quarter_results q
      SET status = 'provisional', reopen_reason = btrim(p_reason), updated_at = now(), updated_by = p_by
      WHERE q.quarter = p_period AND q.status = 'locked' AND q.plan_id = ANY (p_plan_ids);
  END IF;
  GET DIAGNOSTICS v_got = ROW_COUNT;
  IF v_got <> v_want THEN
    RAISE EXCEPTION 'not locked';
  END IF;
  RETURN v_got;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.lock_incentive_period(text, text, jsonb, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lock_incentive_period(text, text, jsonb, uuid, timestamptz) TO service_role;
REVOKE EXECUTE ON FUNCTION public.reopen_incentive_period(text, text, uuid[], text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reopen_incentive_period(text, text, uuid[], text, uuid) TO service_role;

COMMIT;
