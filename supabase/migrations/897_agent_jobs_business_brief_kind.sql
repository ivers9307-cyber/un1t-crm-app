-- 897 — BIZBRIEF.1: the business_brief job kind.
-- (docs/superpowers/specs/2026-12-03-business-brief-design.md)
--
-- APPLIED to the live database on 3 Dec 2026 (Richard's go-ahead), before the
-- code that depends on it deployed.
--
-- WHY
-- Mig 889 limits agent_jobs.kind BY THE DATABASE to the kinds the code
-- defines; mig 891 widened it for the sales brief. BIZBRIEF.1 adds the weekly
-- business brief: a job kind 'business_brief' that tells a studio how its
-- member base, pauses, late payments and activity moved week over week.
-- Until the CHECK lists it, a job of that kind cannot be saved.
--
-- Apply BEFORE the deploy: code that offers the kind against a database that
-- refuses it fails every save of such a job with a constraint error. The
-- other order is harmless: only the code's own list (JOB_KIND_KEYS) is ever
-- offered or accepted by the routes.
--
-- WHAT
--   * public.agent_jobs: agent_jobs_kind_check is dropped and added again as
--     kind IN ('todays_classes', 'sales_brief', 'business_brief'), in one
--     transaction, so the column is never unchecked.
-- Nothing else changes: no column, index, trigger, function, policy or grant.
--
-- The ADD validates the rows already there; every one passed the narrower
-- list, so it cannot fail, and the table holds a handful of rows.
-- lock_timeout stops the ALTER queueing behind a long transaction.
--
-- Forward-only. Safe to run twice.
-- Rollback: remove or re-kind every agent_jobs row with kind 'business_brief',
-- then drop the constraint and add it back as mig 891 left it.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.agent_jobs
  DROP CONSTRAINT agent_jobs_kind_check;

ALTER TABLE public.agent_jobs
  ADD CONSTRAINT agent_jobs_kind_check
    CHECK (kind IN ('todays_classes', 'sales_brief', 'business_brief'));

COMMIT;
