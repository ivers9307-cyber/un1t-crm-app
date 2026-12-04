-- 890 — MCPAGENT.2: the heartbeat rows for the two agent-job crons.
-- (docs/superpowers/specs/2026-11-29-mcp-studio-agents-design.md, piece 2,
--  sections 2.1 and 2.4; plan docs/superpowers/plans/2026-12-01-studio-agents-piece-2.md
--  task 8.)
--
-- NOT APPLIED when this file was written. APPLY RIGHT AFTER the code that
-- ships /api/cron/run-agent-jobs and /api/cron/purge-agent-runs DEPLOYS, not
-- before: a row seeded early goes stale after interval + grace if the deploy
-- is slower, and pages for a cron that does not exist yet. Mig 889 created
-- the tables and deliberately left these rows out for that reason (the mig
-- 801 / 802 split).
--
-- THE HEARTBEATS
-- ──────────────
-- CLAUDE.md: route + vercel.json entry + defineCron({ heartbeat }) + THIS
-- ROW, together.
--
--   * run-agent-jobs: every 5 minutes (vercel.json). expected_interval 300s,
--     grace 600s: one missed pass never pages, three in a row do (the sizing
--     of mia-purchase-intents, mig 755). The pass stamps when it did not
--     fail; a pass with nothing due is a clean pass.
--   * purge-agent-runs: daily at 04:45 UTC (vercel.json). expected_interval
--     86400s, grace 43200s: one missed day plus half a day before it pages
--     (the sizing of purge-mcp-tool-calls, mig 802).
--
-- Both are born healthy (last_ok_at = now()) so neither can page before its
-- first real tick: the mig 561/563 lesson.
--
-- Forward-only and idempotent: ON CONFLICT on the row. No DDL, so no advisor
-- run is needed.

BEGIN;

INSERT INTO public.cron_heartbeats (name, last_ok_at, expected_interval_seconds, grace_seconds, notes)
VALUES
  (
    'run-agent-jobs',
    now(),
    300,
    600,
    'MCPAGENT.2: every 5 minutes. Finds the agent jobs that are due on each studio''s own clock (locations.timezone) and the "run now" requests, claims each scheduled run by inserting its public.agent_runs row (unique on job and local date), runs it as the agent, stores the brief and emails the job''s list. Stamps on a pass that did not fail, a pass with nothing due included.'
  ),
  (
    'purge-agent-runs',
    now(),
    86400,
    43200,
    'MCPAGENT.2: daily 90-day retention purge of agent runs: public.agent_runs rows whose started_at is older than 90 days (mig 889; the stored brief carries member names). Their agent_tool_calls rows go with them. Pages with .range() (500 ids a page, at most 20 pages a run); stamps only on a clean run, idle runs included; a failed scan or delete answers 500 and does not stamp. last_outcome carries { cutoff, deleted }.'
  )
ON CONFLICT (name) DO UPDATE
  SET last_ok_at = now(),
      expected_interval_seconds = EXCLUDED.expected_interval_seconds,
      grace_seconds = EXCLUDED.grace_seconds,
      notes = EXCLUDED.notes;

COMMIT;
