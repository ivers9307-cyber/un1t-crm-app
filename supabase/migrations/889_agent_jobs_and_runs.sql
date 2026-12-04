-- 889 — MCPAGENT.2: agent jobs, their recipients, runs and tool calls.
-- (docs/superpowers/specs/2026-11-29-mcp-studio-agents-design.md, piece 2,
--  section 2.1; plan docs/superpowers/plans/2026-12-01-studio-agents-piece-2.md
--  task 1.)
--
-- NOT APPLIED when this file was written. Applying is a rollout step for
-- Richard's go-ahead; apply it BEFORE the code that depends on it deploys.
--
-- ===========================================================================
-- WHY
-- ===========================================================================
-- Piece 1 (mig 880) gave the CRM agents: an identity, a studio, a role. They
-- do nothing yet. Piece 2 gives an agent a JOB: a kind of brief, a time on
-- the studio's clock, the days it runs and the people it is emailed to. A
-- cron runs each due job as that agent and keeps what it produced.
--
-- Four things need a home:
--   * the job itself and who it goes to (set by an organisation admin);
--   * each run: the claim that stops two cron passes both running the same
--     day's brief, what it cost, how it ended, and the brief it stored;
--   * which tools a run called (never their arguments or results), so a
--     surprising brief can be traced. mcp_tool_calls stays MCP-only.
--
-- ===========================================================================
-- WHAT
-- ===========================================================================
--   * public.agent_jobs: one row per job. kind is limited BY THE DATABASE to
--     the kinds the code defines (only 'todays_classes' today; piece 3 widens
--     the CHECK). local_time is a wall-clock time at the agent's studio
--     (locations.timezone decides the instant, in code). days are ISO
--     weekdays, 1 (Monday) to 7 (Sunday), at least one. send_when_empty:
--     whether a day with nothing to report is still emailed. run_requested_at
--     and run_requested_by are the "run now" request the next cron pass picks
--     up. schedule_from is where the schedule counts from (created, switched
--     back on, or its time or days changed): an occurrence due before it is
--     neither run nor recorded as missed. Soft removal (removed_at), never a
--     delete. At most 5 live jobs per agent; a job stays with its agent for
--     life.
--   * public.agent_job_recipients: the people a job's brief is emailed to,
--     one row per (job, person). Never a service account: an agent is not a
--     reader. Whether a person still qualifies (still at the studio, still
--     allowed, not tombstoned) is judged by code at send time, not here.
--   * public.agent_runs: one row per run. A scheduled run's row IS the claim:
--     unique on (job_id, local_date) where trigger = 'schedule', so two
--     overlapping cron passes cannot both run a day's brief. Manual runs are
--     not claims. result holds the stored brief, which carries member names,
--     so the table is service-role only and a daily cron deletes rows after
--     90 days. cost_cents and the token counts are the sum over every attempt
--     of the row. brief_status is what the stored brief is (ok, plain,
--     skipped_cap), so a run whose delivery failed can be sent again without
--     the model and end with that status. failed_recipients counts the
--     emails that could not be sent.
--   * public.agent_tool_calls: tool name, ok, error code and duration for
--     each tool a run called. Deleted with its run.
--   * private.agent_jobs_guard(): the limit of 5, the fixed agent and
--     updated_at.
--   * private.agent_job_recipients_guard(): refuses a service-account
--     profile.
--   * audit_mutation on agent_jobs and agent_job_recipients (the two an admin
--     edits). Runs and tool calls are machine rows and are their own history;
--     they are not audited.
--
-- Closed to every client session: RLS on, no policy, REVOKE ALL from anon and
-- authenticated (mig 677 already makes that the default; stated anyway).
-- Written and read only by service-role code.
--
-- The two trigger functions are SECURITY INVOKER (unlike mig 880's): only
-- service-role code can write these tables at all, so the function never runs
-- under a client session's policies and needs nobody else's rights.
--
-- Rollback: DROP the four tables (agent_tool_calls, agent_runs,
-- agent_job_recipients, agent_jobs, in that order) and the two functions
-- (nothing else references them).
-- ===========================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Jobs.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agent_jobs (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id         uuid        NOT NULL REFERENCES public.studio_agents(id),
  kind             text        NOT NULL,
  local_time       time        NOT NULL,
  days             smallint[]  NOT NULL,
  send_when_empty  boolean     NOT NULL DEFAULT false,
  enabled          boolean     NOT NULL DEFAULT true,
  run_requested_at timestamptz,
  run_requested_by uuid        REFERENCES public.profiles(id),
  schedule_from    timestamptz NOT NULL DEFAULT now(),
  created_by       uuid        REFERENCES public.profiles(id),
  updated_by       uuid        REFERENCES public.profiles(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  removed_at       timestamptz,
  removed_by       uuid        REFERENCES public.profiles(id),
  CONSTRAINT agent_jobs_kind_check
    CHECK (kind IN ('todays_classes')),
  -- ISO weekdays: at least one, each 1 to 7, a flat list with no NULL.
  CONSTRAINT agent_jobs_days_check
    CHECK (
      array_ndims(days) = 1
      AND cardinality(days) BETWEEN 1 AND 7
      AND array_position(days, NULL) IS NULL
      AND days <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[]
    )
);

COMMENT ON TABLE public.agent_jobs IS
  'MCPAGENT.2: a job an agent runs on its studio''s clock (a kind, a local time, ISO weekdays). Soft-removed, never deleted. Service role only.';
COMMENT ON COLUMN public.agent_jobs.local_time IS
  'Wall-clock time at the agent''s studio; code turns it into an instant with locations.timezone.';
COMMENT ON COLUMN public.agent_jobs.days IS
  'ISO weekdays the job runs on: 1 = Monday to 7 = Sunday.';
COMMENT ON COLUMN public.agent_jobs.schedule_from IS
  'The schedule counts from here: set when the job is created, switched back on, or its time or days change. An occurrence due before it is neither run nor recorded as missed.';

CREATE INDEX IF NOT EXISTS agent_jobs_agent_idx
  ON public.agent_jobs (agent_id)
  WHERE removed_at IS NULL;

ALTER TABLE public.agent_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_jobs FROM anon, authenticated;

CREATE OR REPLACE FUNCTION private.agent_jobs_guard()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path TO ''
AS $function$
declare
  v_live integer;
begin
  if tg_op = 'UPDATE' then
    if NEW.agent_id is distinct from OLD.agent_id then
      raise exception 'agent_jobs: the agent cannot change'
        using errcode = 'check_violation';
    end if;
    NEW.updated_at := now();
    -- Only bringing a removed job back can raise the live count.
    if not (OLD.removed_at is not null and NEW.removed_at is null) then
      return NEW;
    end if;
  elsif NEW.removed_at is not null then
    return NEW;
  end if;

  -- Serialise per agent so two concurrent inserts cannot both count four
  -- and both pass (as mig 880's limit).
  perform pg_advisory_xact_lock(hashtext('agent_jobs:' || NEW.agent_id::text));
  select count(*) into v_live
  from public.agent_jobs j
  where j.agent_id = NEW.agent_id and j.removed_at is null and j.id <> NEW.id;
  if v_live >= 5 then
    raise exception 'agent_jobs: limit of 5 live jobs per agent'
      using errcode = 'check_violation';
  end if;

  return NEW;
end
$function$;

REVOKE EXECUTE ON FUNCTION private.agent_jobs_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS agent_jobs_guard ON public.agent_jobs;
CREATE TRIGGER agent_jobs_guard
  BEFORE INSERT OR UPDATE ON public.agent_jobs
  FOR EACH ROW EXECUTE FUNCTION private.agent_jobs_guard();

-- ---------------------------------------------------------------------------
-- Who a job's brief is emailed to.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agent_job_recipients (
  job_id     uuid        NOT NULL REFERENCES public.agent_jobs(id) ON DELETE CASCADE,
  profile_id uuid        NOT NULL REFERENCES public.profiles(id),
  added_by   uuid        REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job_id, profile_id)
);

COMMENT ON TABLE public.agent_job_recipients IS
  'MCPAGENT.2: the people a job''s brief is emailed to. Never a service account. Whether a person still qualifies is judged by code at send time. Service role only.';

CREATE INDEX IF NOT EXISTS agent_job_recipients_profile_idx
  ON public.agent_job_recipients (profile_id);

ALTER TABLE public.agent_job_recipients ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_job_recipients FROM anon, authenticated;

CREATE OR REPLACE FUNCTION private.agent_job_recipients_guard()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path TO ''
AS $function$
begin
  if exists (
    select 1 from public.profiles p
    where p.id = NEW.profile_id and p.is_service_account
  ) then
    raise exception 'agent_job_recipients: a service account cannot receive a brief'
      using errcode = 'check_violation';
  end if;
  return NEW;
end
$function$;

REVOKE EXECUTE ON FUNCTION private.agent_job_recipients_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS agent_job_recipients_guard ON public.agent_job_recipients;
CREATE TRIGGER agent_job_recipients_guard
  BEFORE INSERT OR UPDATE OF profile_id ON public.agent_job_recipients
  FOR EACH ROW EXECUTE FUNCTION private.agent_job_recipients_guard();

-- ---------------------------------------------------------------------------
-- Runs. A scheduled run's row is the claim for (job, studio-local date).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agent_runs (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id             uuid        NOT NULL REFERENCES public.agent_jobs(id),
  agent_id           uuid        NOT NULL REFERENCES public.studio_agents(id),
  organization_id    uuid        NOT NULL REFERENCES public.organizations(id),
  location_id        uuid        NOT NULL REFERENCES public.locations(id),
  local_date         date        NOT NULL,
  trigger            text        NOT NULL,
  requested_by       uuid        REFERENCES public.profiles(id),
  status             text        NOT NULL,
  attempts           smallint    NOT NULL DEFAULT 1,
  error_code         text,
  model              text,
  input_tokens       integer     NOT NULL DEFAULT 0,
  output_tokens      integer     NOT NULL DEFAULT 0,
  cost_cents         numeric     NOT NULL DEFAULT 0,
  result             jsonb,
  brief_status       text,
  emailed_count      integer,
  skipped_recipients integer,
  failed_recipients  integer,
  started_at         timestamptz NOT NULL DEFAULT now(),
  finished_at        timestamptz,
  CONSTRAINT agent_runs_trigger_check
    CHECK (trigger IN ('schedule', 'manual')),
  CONSTRAINT agent_runs_status_check
    CHECK (status IN ('running', 'ok', 'plain', 'failed', 'missed', 'skipped_cap', 'skipped_off')),
  -- What the stored brief is, whatever became of its delivery. NULL: no brief.
  CONSTRAINT agent_runs_brief_status_check
    CHECK (brief_status IN ('ok', 'plain', 'skipped_cap'))
);

COMMENT ON TABLE public.agent_runs IS
  'MCPAGENT.2: one run of an agent job. A scheduled run''s row is the claim for its (job, local_date). result holds the stored brief (member names): service role only, purged after 90 days.';
COMMENT ON COLUMN public.agent_runs.local_date IS
  'The date at the studio (locations.timezone) the run is for.';
COMMENT ON COLUMN public.agent_runs.cost_cents IS
  'The sum over every attempt of this row (a retry adds to it), as input_tokens and output_tokens are.';
COMMENT ON COLUMN public.agent_runs.brief_status IS
  'The status the stored brief had when it was built (ok, plain or skipped_cap), stamped whenever result is. A run whose delivery failed is retried by sending the stored brief again, never by asking the model again, and then takes this status.';
COMMENT ON COLUMN public.agent_runs.failed_recipients IS
  'People on the list whose email could not be sent on the last delivery.';

CREATE UNIQUE INDEX IF NOT EXISTS agent_runs_schedule_claim
  ON public.agent_runs (job_id, local_date)
  WHERE trigger = 'schedule';

CREATE INDEX IF NOT EXISTS agent_runs_location_started_idx
  ON public.agent_runs (location_id, started_at DESC);

CREATE INDEX IF NOT EXISTS agent_runs_agent_date_idx
  ON public.agent_runs (agent_id, local_date);

CREATE INDEX IF NOT EXISTS agent_runs_started_idx
  ON public.agent_runs (started_at);

ALTER TABLE public.agent_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_runs FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- Which tools a run called. Never arguments, never results.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agent_tool_calls (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id      uuid        NOT NULL REFERENCES public.agent_runs(id) ON DELETE CASCADE,
  tool        text        NOT NULL,
  ok          boolean     NOT NULL,
  error_code  text,
  duration_ms integer,
  created_at  timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.agent_tool_calls IS
  'MCPAGENT.2: the tools one agent run called (name, ok, error code, duration). Never arguments or results. Deleted with its run. Service role only.';

CREATE INDEX IF NOT EXISTS agent_tool_calls_run_idx
  ON public.agent_tool_calls (run_id);

ALTER TABLE public.agent_tool_calls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_tool_calls FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- Audit, for the two tables an admin edits. Actor from the named column for
-- a service-role write (mig 733's arguments). A recipient row has no id, so
-- its target is 'agent_job_recipients/<job_id>'.
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS audit_mutation ON public.agent_jobs;
CREATE TRIGGER audit_mutation
  AFTER INSERT OR UPDATE OR DELETE ON public.agent_jobs
  FOR EACH ROW EXECUTE FUNCTION private.log_mutation('id', 'updated_by');

DROP TRIGGER IF EXISTS audit_mutation ON public.agent_job_recipients;
CREATE TRIGGER audit_mutation
  AFTER INSERT OR UPDATE OR DELETE ON public.agent_job_recipients
  FOR EACH ROW EXECUTE FUNCTION private.log_mutation('job_id', 'added_by');

COMMIT;
