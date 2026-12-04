-- 891 — MCPAGENT.3: the sales_brief job kind.
-- (docs/superpowers/specs/2026-11-29-mcp-studio-agents-design.md, piece 3;
--  plan docs/superpowers/plans/2026-12-01-studio-agents-piece-3.md task 1.)
--
-- NOT APPLIED when this file was written. Applying is a rollout step for
-- Richard's go-ahead; apply it BEFORE the code that depends on it deploys.
--
-- ===========================================================================
-- WHY
-- ===========================================================================
-- Mig 889 limits agent_jobs.kind BY THE DATABASE to the kinds the code
-- defines, and said piece 3 would widen the CHECK. Piece 3 adds the morning
-- sales brief: a job kind 'sales_brief' that tells a studio, class by class,
-- which booked people are worth a conversation about joining. Until the
-- CHECK lists it, a job of that kind cannot be saved.
--
-- Apply BEFORE the deploy: code that offers the kind against a database that
-- refuses it fails every save of a sales brief job with a constraint error.
-- The other order is harmless: the database allowing a kind the deployed code
-- does not know yet changes nothing, because only the code's own list
-- (JOB_KIND_KEYS) is ever offered or accepted by the routes.
--
-- ===========================================================================
-- WHAT
-- ===========================================================================
--   * public.agent_jobs: the constraint agent_jobs_kind_check is dropped and
--     added again as kind IN ('todays_classes', 'sales_brief'). A CHECK
--     cannot be altered in place, so it is drop and add, in one transaction:
--     no moment exists in which the column is unchecked.
--
-- Nothing else changes: no column, no other constraint, no index, no trigger,
-- no function, no policy, no grant. The table stays closed to every client
-- session as mig 889 left it.
--
-- The list is the database's copy of JOB_KIND_KEYS
-- (src/lib/studio-agents/jobs/index.js). jobs.test.js compares the latest
-- migration that sets agent_jobs_kind_check with that list, so the next kind
-- needs a migration like this one.
--
-- The ADD validates the rows already there. Every one passed the narrower
-- list, so it cannot fail; the table holds a handful of rows, so the scan
-- under the table lock is instant. lock_timeout stops the ALTER queueing
-- behind a long transaction and blocking the cron's reads behind it.
--
-- Forward-only. Safe to run twice: the second run drops the constraint this
-- file added and adds the same one.
--
-- Rollback: first remove or re-kind every agent_jobs row with kind
-- 'sales_brief' (the narrower CHECK refuses to validate while one exists),
-- then drop agent_jobs_kind_check and add it back as
-- CHECK (kind IN ('todays_classes')), in one transaction.
-- ===========================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.agent_jobs
  DROP CONSTRAINT agent_jobs_kind_check;

ALTER TABLE public.agent_jobs
  ADD CONSTRAINT agent_jobs_kind_check
    CHECK (kind IN ('todays_classes', 'sales_brief'));

COMMIT;
