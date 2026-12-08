// MCPAGENT.1 — the fixed facts about a studio agent (public.studio_agents,
// mig 880). The role ceiling and the limit are ALSO enforced by the database
// (studio_agents_role_check, private.studio_agents_guard); these are the
// same values for the routes, the card and the tests.

import { MODEL_FOR } from '@/lib/ai-models'

/** Roles an agent may hold. Never owner, never master, never an org admin. */
export const AGENT_ROLES = Object.freeze(['staff', 'reception', 'head_coach', 'manager'])

export const AGENT_ROLE_LABELS = Object.freeze({
  staff: 'Staff',
  reception: 'Reception',
  head_coach: 'Head coach',
  manager: 'Manager',
})

/** `.invalid` is reserved: the address can never receive mail. */
export const AGENT_EMAIL_DOMAIN = 'agents.invalid'

export const MAX_AGENTS_PER_STUDIO = 5
export const DEFAULT_DAILY_SPEND_CAP_CENTS = 200
export const MAX_DAILY_SPEND_CAP_CENTS = 5000

/** The message private.studio_agents_guard() raises at the limit (mig 880). */
export const AGENT_LIMIT_MESSAGE = 'studio_agents: limit of 5 live agents per studio'

/** Every studio_agents column server code reads. Never sent to a client whole. */
export const STUDIO_AGENT_COLUMNS = [
  'id', 'profile_id', 'organization_id', 'location_id', 'name', 'role', 'permissions',
  'may_read_pay', 'daily_spend_cap_cents', 'enabled', 'created_at', 'updated_at', 'removed_at',
].join(', ')

// ── MCPAGENT.2 — the runner and jobs (mig 889) ──────────────────────────────

/** The one model a scheduled agent runs on (Anthropic Messages API). */
export const STUDIO_AGENT_MODEL = MODEL_FOR.studioAgents

/** One run: how much the model may do before code finishes the brief without it. */
export const MAX_TOOL_CALLS_PER_RUN = 20
export const MAX_MODEL_TURNS_PER_RUN = 12
/** Per model call. */
export const RUN_MAX_OUTPUT_TOKENS = 2000
/**
 * Per model call when the kind gathered its facts in groups (MCPAGENT.3): the
 * answer is a line of advice per person, so a busy day needs the longer room.
 * What a run may cost is still bounded by the agent's daily ceiling.
 */
export const RUN_MAX_OUTPUT_TOKENS_GROUPED = 4000
export const RUN_DEADLINE_MS = 120_000

/** A scheduled job more than this late is `missed`, not run. */
export const LATE_LIMIT_MINUTES = 180
/** One run and two retries. */
export const MAX_SCHEDULED_ATTEMPTS = 3
/** A `running` row older than this died mid-run: failed (`timed_out`), then retried. */
export const STALE_RUNNING_MINUTES = 10
/** A "run now" request no pass took within this long is dropped, so it can never fire days later. */
export const RUN_REQUEST_MAX_AGE_MINUTES = 60
/** The statuses a stored brief can have (agent_runs.brief_status, the same list as the CHECK in mig 889). */
export const BRIEF_STATUSES = Object.freeze(['ok', 'plain', 'skipped_cap'])

/** Also enforced by the database (the agent_jobs limit trigger, mig 889). */
export const MAX_JOBS_PER_AGENT = 5
export const MAX_RECIPIENTS_PER_JOB = 20
export const RUN_RETENTION_DAYS = 90
/** How long one cron pass keeps starting runs. */
// The pass stops STARTING runs here. It must leave room for one whole run
// (RUN_DEADLINE_MS) plus its delivery inside the route's maxDuration (300 s):
// a run killed by the platform never stamps its cost, and unstamped cost is
// spend the agent's daily ceiling cannot see. 300 - 120 - 30 = 150.
export const CRON_BUDGET_MS = 150_000

/** agent_runs.status, the same list as the CHECK in mig 889 (jobs/jobs.test.js compares them). */
export const RUN_STATUSES = Object.freeze(['running', 'ok', 'plain', 'failed', 'missed', 'skipped_cap', 'skipped_off'])

/** Every agent_jobs column server code reads. */
export const AGENT_JOB_COLUMNS = [
  'id', 'agent_id', 'kind', 'local_time', 'days', 'send_when_empty', 'enabled', 'run_requested_at', 'run_requested_by',
  'schedule_from', 'created_by', 'updated_by', 'created_at', 'updated_at', 'removed_at', 'removed_by',
].join(', ')

/**
 * Every agent_runs column server code reads. `result` is the stored BriefDoc.
 * `cost_cents`, `input_tokens` and `output_tokens` are the sum over every
 * attempt of the row.
 */
export const AGENT_RUN_COLUMNS = [
  'id', 'job_id', 'agent_id', 'organization_id', 'location_id', 'local_date', 'trigger', 'requested_by', 'status',
  'attempts', 'error_code', 'model', 'input_tokens', 'output_tokens', 'cost_cents', 'result', 'brief_status',
  'emailed_count', 'skipped_recipients', 'failed_recipients', 'started_at', 'finished_at',
].join(', ')
