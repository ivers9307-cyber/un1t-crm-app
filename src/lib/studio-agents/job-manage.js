// MCPAGENT.2 — an agent's jobs (public.agent_jobs and
// agent_job_recipients, mig 889): list, create, edit, remove, "run now" and
// the run history. Called only by the org-agents job routes, which have
// already decided the caller is an organisation admin; loadJobAgent is how
// they find the agent, and it looks only inside the organisations the caller
// administers.
//
// Every query here names the agent: a job id is only ever read together with
// `agent_id`, so a job of another agent (or another organisation) answers
// exactly like a job that does not exist.
//
// A job's schedule counts from `schedule_from`: now when it is created, and
// now again when it is switched back on or its time or days change. The
// scheduler (schedule.js) never acts for an occurrence due before it, so a
// job made at 14:00 for 07:00 is not "missed" today and first runs tomorrow.
//
// A "run now" request belongs to a job that is on, of an agent that is on:
// it is refused otherwise, and switching the job off or removing it clears a
// request that was waiting.
//
// Nothing here deletes a job or a run. Removing a job sets removed_at; its
// runs stay as history until the 90-day purge. The only rows deleted are
// agent_job_recipients rows a person was taken off.
//
// Recipients are picked from the people who could be emailed a brief at the
// agent's studio NOW (recipientCandidates): never a typed address, never a
// person at another studio. The list is judged again at send time
// (recipients.js), so a person who stops qualifying later is skipped then.
//
// The stored brief (agent_runs.result) carries member names and is never read
// here: history is the outcome, the cost and the tool names.

import { logError } from '@/lib/log'
import { uuidLike } from '@/lib/validate'
import { BRIEF_STATUSES, MAX_JOBS_PER_AGENT, AGENT_JOB_COLUMNS, STUDIO_AGENT_COLUMNS } from './constants'
import { sendBriefToOne } from './deliver'
import { jobKind } from './jobs/index.js'
import { agentOrganizationFor } from './manage'
import { recipientCandidates } from './recipients'
import { agentAccessOn } from './tool-door'

const SCOPE = 'studio-agents/jobs'

/** The message private.agent_jobs_guard() raises at the limit (mig 889). */
export const AGENT_JOB_LIMIT_MESSAGE = 'agent_jobs: limit of 5 live jobs per agent'

/** How many runs the history shows. */
export const RUN_HISTORY_LIMIT = 30

/** What history reads of a run. Never `result`: the stored brief stays on the server. */
const RUN_HISTORY_COLUMNS = 'id, trigger, status, error_code, started_at, finished_at, cost_cents, emailed_count, skipped_recipients, failed_recipients, brief_status'
const LAST_RUN_COLUMNS = 'status, started_at, cost_cents, emailed_count'
/** What the routes need of the agent's studio: `features` decides who holds Contacts. */
const STUDIO_COLUMNS = 'id, name, organization_id, features'

const isId = (value) => uuidLike.safeParse(value).success
const hhmm = (time) => String(time ?? '').slice(0, 5)
const sortedDays = (days) => [...new Set(days)].sort((a, b) => a - b)
const unique = (ids) => [...new Set(ids || [])]
const sameDays = (a, b) => sortedDays((a || []).map(Number)).join(',') === sortedDays((b || []).map(Number)).join(',')

async function loadStudio(db, agent) {
  const { data, error } = await db.from('locations')
    .select(STUDIO_COLUMNS)
    .eq('id', agent.location_id)
    .eq('organization_id', agent.organization_id)
    .maybeSingle()
  if (error) throw new Error(`Failed to load the agent's studio: ${error.message}`)
  return data || null
}

/**
 * The live agent with this id and its studio, read ONLY inside the
 * organisations the caller administers. `adminOrgIds` null means a master. An
 * agent elsewhere, a removed agent and an unknown id all answer null.
 *
 * @param {object} db a service-role supabase client
 * @param {{ agentId: string, adminOrgIds: string[] | null }} args
 * @returns {Promise<{ agent: object, studio: { id: string, name: string, organization_id: string, features: object } } | null>}
 * @throws when a read fails
 */
export async function loadJobAgent(db, { agentId, adminOrgIds }) {
  const orgId = await agentOrganizationFor(db, { agentId, adminOrgIds })
  if (!orgId) return null
  const { data: agent, error } = await db.from('studio_agents')
    .select(STUDIO_AGENT_COLUMNS)
    .eq('id', agentId)
    .eq('organization_id', orgId)
    .is('removed_at', null)
    .maybeSingle()
  if (error) throw new Error(`Failed to load the agent: ${error.message}`)
  if (!agent) return null
  const studio = await loadStudio(db, agent)
  return studio ? { agent, studio } : null
}

/** This agent's live job with this id, or null. */
async function findLiveJob(db, agent, jobId) {
  if (!isId(jobId)) return null
  const { data, error } = await db.from('agent_jobs')
    .select(AGENT_JOB_COLUMNS)
    .eq('id', jobId)
    .eq('agent_id', agent.id)
    .is('removed_at', null)
    .maybeSingle()
  if (error) throw new Error(`Failed to load the job: ${error.message}`)
  return data || null
}

async function liveJobs(db, agent) {
  const { data, error } = await db.from('agent_jobs')
    .select(AGENT_JOB_COLUMNS)
    .eq('agent_id', agent.id)
    .is('removed_at', null)
    .order('created_at')
    .order('id')
  if (error) throw new Error(`Failed to load the jobs: ${error.message}`)
  return data || []
}

/** `job_id → profile ids` for these jobs. At most 5 jobs of 20 people: one page. */
async function listsFor(db, jobIds) {
  const lists = new Map(jobIds.map((id) => [id, []]))
  if (jobIds.length === 0) return lists
  const { data, error } = await db.from('agent_job_recipients')
    .select('job_id, profile_id')
    .in('job_id', jobIds)
    .order('job_id')
    .order('profile_id')
  if (error) throw new Error(`Failed to load the job lists: ${error.message}`)
  for (const row of data || []) lists.get(row.job_id)?.push(row.profile_id)
  return lists
}

async function namesFor(db, profileIds) {
  const names = new Map()
  if (profileIds.length === 0) return names
  const { data, error } = await db.from('profiles').select('id, full_name').in('id', profileIds)
  if (error) throw new Error(`Failed to load the people on the list: ${error.message}`)
  for (const row of data || []) names.set(row.id, row.full_name)
  return names
}

async function lastRunFor(db, agent, jobId) {
  const { data, error } = await db.from('agent_runs')
    .select(LAST_RUN_COLUMNS)
    .eq('job_id', jobId)
    .eq('agent_id', agent.id)
    .order('started_at', { ascending: false })
    .limit(1)
  if (error) throw new Error(`Failed to load the last run: ${error.message}`)
  const run = data?.[0]
  return run ? { status: run.status, started_at: run.started_at, cost_cents: run.cost_cents, emailed_count: run.emailed_count ?? null } : null
}

/** JobViews for these job rows. */
async function toViews(db, agent, studio, jobs) {
  if (jobs.length === 0) return []
  const lists = await listsFor(db, jobs.map((job) => job.id))
  // Who qualifies depends on the job's kind: one read per kind met.
  const kinds = unique(jobs.map((job) => job.kind))
  const [names, byKind, lastRuns] = await Promise.all([
    namesFor(db, unique([...lists.values()].flat())),
    Promise.all(kinds.map((kind) => recipientCandidates(db, studio, { kind }))),
    Promise.all(jobs.map((job) => lastRunFor(db, agent, job.id))),
  ])
  const qualifying = new Map(kinds.map((kind, index) => [kind, new Set(byKind[index].map((person) => person.id))]))
  return jobs.map((job, index) => ({
    id: job.id,
    kind: job.kind,
    kind_label: jobKind(job.kind)?.label ?? job.kind,
    local_time: hhmm(job.local_time),
    days: sortedDays(job.days || []),
    send_when_empty: job.send_when_empty === true,
    enabled: job.enabled === true,
    run_requested_at: job.run_requested_at ?? null,
    recipients: (lists.get(job.id) || [])
      .map((id) => ({ id, full_name: names.get(id) ?? null, qualifies: qualifying.get(job.kind)?.has(id) === true }))
      .sort((a, b) => String(a.full_name || '').localeCompare(String(b.full_name || '')) || String(a.id).localeCompare(String(b.id))),
    last_run: lastRuns[index],
  }))
}

/**
 * The agent's live jobs, oldest first.
 *
 * JobView: `{ id, kind, kind_label, local_time ('HH:MM'), days, send_when_empty,
 * enabled, run_requested_at, recipients: [{ id, full_name, qualifies }],
 * last_run: { status, started_at, cost_cents, emailed_count } | null }`.
 * `qualifies` is whether the person could be emailed a brief at the studio now.
 *
 * @param {object} db a service-role supabase client
 * @param {object} agent a live studio_agents row
 * @param {{ studio?: object }} [options] the agent's studio (with `features`), when the caller already holds it
 * @throws when a read fails
 */
export async function listJobs(db, agent, { studio } = {}) {
  const jobs = await liveJobs(db, agent)
  if (jobs.length === 0) return []
  const at = studio || await loadStudio(db, agent)
  if (!at) throw new Error("Failed to load the agent's studio: no such studio")
  return toViews(db, agent, at, jobs)
}

/** How a refused insert reads: a race the pre-check could not see. */
function insertRefusal(error) {
  return String(error?.message || '').includes(AGENT_JOB_LIMIT_MESSAGE) ? 'limit_reached' : 'failed'
}

/**
 * @param {object} db
 * @param {{ agent: object, studio: object, actorId: string,
 *   input: { kind: string, local_time: string, days: number[], recipient_ids?: string[], send_when_empty?: boolean, enabled?: boolean } }} args
 *   `input` has passed the route's schema.
 * @returns {Promise<{ ok: true, job: object } | { ok: false, code: 'limit_reached' | 'invalid_recipient' | 'failed' }>}
 */
export async function createJob(db, { agent, studio, input, actorId }) {
  const recipientIds = unique(input.recipient_ids)

  // Every check that can refuse runs BEFORE the write, so a refusal leaves
  // nothing behind. The database repeats the limit for a race.
  try {
    if ((await liveJobs(db, agent)).length >= MAX_JOBS_PER_AGENT) return { ok: false, code: 'limit_reached' }
    if (recipientIds.length > 0) {
      const candidates = new Set((await recipientCandidates(db, studio, { kind: input.kind })).map((person) => person.id))
      if (recipientIds.some((id) => !candidates.has(id))) return { ok: false, code: 'invalid_recipient', kind: input.kind }
    }
  } catch (err) {
    logError(SCOPE, 'create: pre-checks failed', { err, agentId: agent.id })
    return { ok: false, code: 'failed' }
  }

  const { data: job, error } = await db.from('agent_jobs').insert({
    agent_id: agent.id,
    kind: input.kind,
    local_time: input.local_time,
    days: sortedDays(input.days),
    send_when_empty: input.send_when_empty === true,
    enabled: input.enabled !== false,
    schedule_from: new Date().toISOString(),
    created_by: actorId,
    updated_by: actorId,
  }).select(AGENT_JOB_COLUMNS).single()
  if (error || !job) {
    const code = insertRefusal(error)
    if (code === 'failed') logError(SCOPE, 'create: job not written', { err: error, agentId: agent.id })
    return { ok: false, code }
  }

  if (recipientIds.length > 0) {
    const { error: listError } = await db.from('agent_job_recipients')
      .insert(recipientIds.map((profile_id) => ({ job_id: job.id, profile_id, added_by: actorId })))
    if (listError) {
      logError(SCOPE, 'create: list not written', { err: listError, jobId: job.id })
      // A job with no list would run and email nobody, looking saved. Retire
      // it (never a delete: an audit row already names it).
      const { error: retireError } = await db.from('agent_jobs')
        .update({ enabled: false, removed_at: new Date().toISOString(), removed_by: actorId, updated_by: actorId })
        .eq('id', job.id)
        .eq('agent_id', agent.id)
      if (retireError) logError(SCOPE, 'create: job without a list not retired', { err: retireError, jobId: job.id })
      return { ok: false, code: 'failed' }
    }
  }

  try {
    const [view] = await toViews(db, agent, studio, [job])
    return { ok: true, job: view }
  } catch (err) {
    // The job is saved; only reading it back failed.
    logError(SCOPE, 'create: saved, but not read back', { err, jobId: job.id })
    return { ok: false, code: 'failed' }
  }
}

/**
 * @param {object} db
 * @param {{ agent: object, studio: object, jobId: string, actorId: string,
 *   patch: { kind?: string, local_time?: string, days?: number[], recipient_ids?: string[], send_when_empty?: boolean, enabled?: boolean } }} args
 *   Any other key in `patch` (the agent, above all) is ignored: a job never
 *   moves. `recipient_ids` REPLACES the list. Only a person being ADDED must
 *   qualify now; one already on the list may stay (they are skipped at send
 *   time while they do not qualify).
 * @returns {Promise<{ ok: true, job: object } | { ok: false, code: 'not_found' | 'invalid_recipient' | 'failed' }>}
 */
export async function updateJob(db, { agent, studio, jobId, patch, actorId }) {
  let job
  let current = []
  let adding = []
  let removing = []
  try {
    job = await findLiveJob(db, agent, jobId)
    if (!job) return { ok: false, code: 'not_found' }
    if (patch?.recipient_ids !== undefined) {
      const wanted = unique(patch.recipient_ids)
      current = (await listsFor(db, [job.id])).get(job.id) || []
      adding = wanted.filter((id) => !current.includes(id))
      removing = current.filter((id) => !wanted.includes(id))
      if (adding.length > 0) {
        const candidates = new Set((await recipientCandidates(db, studio, { kind: patch?.kind ?? job.kind })).map((person) => person.id))
        if (adding.some((id) => !candidates.has(id))) return { ok: false, code: 'invalid_recipient', kind: patch?.kind ?? job.kind }
      }
    }
  } catch (err) {
    logError(SCOPE, 'update: read failed', { err, agentId: agent.id })
    return { ok: false, code: 'failed' }
  }

  const changes = {}
  if (patch?.kind !== undefined) changes.kind = patch.kind
  if (patch?.local_time !== undefined) changes.local_time = patch.local_time
  if (patch?.days !== undefined) changes.days = sortedDays(patch.days)
  if (typeof patch?.send_when_empty === 'boolean') changes.send_when_empty = patch.send_when_empty
  if (typeof patch?.enabled === 'boolean') changes.enabled = patch.enabled

  // A request to run now does not wait for a job that was switched off.
  if (changes.enabled === false) {
    changes.run_requested_at = null
    changes.run_requested_by = null
  }
  // The schedule starts again from now when the job comes back on or is
  // re-timed, so an occurrence that was due before the change is not run
  // late and is not recorded as missed.
  const switchedOn = changes.enabled === true && job.enabled !== true
  const retimed = (changes.local_time !== undefined && hhmm(changes.local_time) !== hhmm(job.local_time))
    || (changes.days !== undefined && !sameDays(changes.days, job.days))
  if (switchedOn || retimed) changes.schedule_from = new Date().toISOString()

  if (Object.keys(changes).length > 0) {
    const { data: updated, error } = await db.from('agent_jobs')
      .update({ ...changes, updated_by: actorId })
      .eq('id', job.id)
      .eq('agent_id', agent.id)
      .is('removed_at', null)
      .select(AGENT_JOB_COLUMNS)
      .maybeSingle()
    if (error) {
      logError(SCOPE, 'update: not saved', { err: error, jobId: job.id })
      return { ok: false, code: 'failed' }
    }
    // Zero rows is not an error to supabase-js: the job was removed between
    // the read and the write.
    if (!updated) return { ok: false, code: 'not_found' }
    job = updated
  }

  if (removing.length > 0) {
    const { error } = await db.from('agent_job_recipients').delete().eq('job_id', job.id).in('profile_id', removing)
    if (error) {
      logError(SCOPE, 'update: list not saved (taking people off)', { err: error, jobId: job.id })
      return { ok: false, code: 'failed' }
    }
  }
  if (adding.length > 0) {
    const { error } = await db.from('agent_job_recipients')
      .insert(adding.map((profile_id) => ({ job_id: job.id, profile_id, added_by: actorId })))
    if (error) {
      logError(SCOPE, 'update: list not saved (adding people)', { err: error, jobId: job.id })
      return { ok: false, code: 'failed' }
    }
  }

  try {
    const [view] = await toViews(db, agent, studio, [job])
    return { ok: true, job: view }
  } catch (err) {
    logError(SCOPE, 'update: saved, but not read back', { err, jobId: job.id })
    return { ok: false, code: 'failed' }
  }
}

/**
 * Remove a job: switched off and marked removed, for good, and a waiting
 * "run now" request is cleared. Its runs and its list stay.
 * @returns {Promise<{ ok: true } | { ok: false, code: 'not_found' | 'failed' }>}
 */
export async function removeJob(db, { agent, jobId, actorId }) {
  if (!isId(jobId)) return { ok: false, code: 'not_found' }
  const { data, error } = await db.from('agent_jobs')
    .update({
      enabled: false, run_requested_at: null, run_requested_by: null, removed_at: new Date().toISOString(), removed_by: actorId,
      updated_by: actorId,
    })
    .eq('id', jobId)
    .eq('agent_id', agent.id)
    .is('removed_at', null)
    .select('id')
    .maybeSingle()
  if (error) {
    logError(SCOPE, 'remove: not saved', { err: error, jobId })
    return { ok: false, code: 'failed' }
  }
  return data ? { ok: true } : { ok: false, code: 'not_found' }
}

/**
 * "Run now": stamp the request. The run-agent-jobs cron picks it up on its
 * next pass as a `manual` run, which does not use up the day's scheduled run.
 * Nothing runs here. Refused while the agent or the job is switched off: the
 * cron only runs jobs that are on, so the request would wait and fire later.
 * A request no pass takes within the hour is dropped (schedule.js).
 * @param {object} db
 * @param {{ agent: { id: string, enabled: boolean }, jobId: string, actorId: string }} args `agent` as read just now
 * @returns {Promise<{ ok: true, queued_at: string } | { ok: false, code: 'not_found' | 'agent_off' | 'job_off' | 'failed' }>}
 */
export async function requestRun(db, { agent, jobId, actorId }) {
  let job
  try {
    job = await findLiveJob(db, agent, jobId)
  } catch (err) {
    logError(SCOPE, 'run now: read failed', { err, agentId: agent.id })
    return { ok: false, code: 'failed' }
  }
  if (!job) return { ok: false, code: 'not_found' }
  if (agent.enabled !== true) return { ok: false, code: 'agent_off' }
  if (job.enabled !== true) return { ok: false, code: 'job_off' }

  const queuedAt = new Date().toISOString()
  const { data, error } = await db.from('agent_jobs')
    .update({ run_requested_at: queuedAt, run_requested_by: actorId, updated_by: actorId })
    .eq('id', job.id)
    .eq('agent_id', agent.id)
    .eq('enabled', true)
    .is('removed_at', null)
    .select('id')
    .maybeSingle()
  if (error) {
    logError(SCOPE, 'run now: not saved', { err: error, jobId: job.id })
    return { ok: false, code: 'failed' }
  }
  // Removed or switched off between the read and the write.
  if (!data) return { ok: false, code: 'not_found' }
  return { ok: true, queued_at: queuedAt }
}

/**
 * The job's last 30 runs, newest first, each with the tools it called.
 * Never the stored brief, never a tool's arguments or result.
 *
 * @returns {Promise<{ ok: true, runs: Array<{ id: string, trigger: string, status: string, error_code: string | null,
 *   started_at: string, finished_at: string | null, cost_cents: number, emailed_count: number | null,
 *   skipped_recipients: number | null, failed_recipients: number | null, calls: Array<{ tool: string, ok: boolean, error_code: string | null, duration_ms: number | null }> }> }
 *   | { ok: false, code: 'not_found' | 'failed' }>}
 */
export async function runHistory(db, { agent, jobId }) {
  try {
    const job = await findLiveJob(db, agent, jobId)
    if (!job) return { ok: false, code: 'not_found' }

    const { data: runs, error } = await db.from('agent_runs')
      .select(RUN_HISTORY_COLUMNS)
      .eq('job_id', job.id)
      .eq('agent_id', agent.id)
      .order('started_at', { ascending: false })
      .limit(RUN_HISTORY_LIMIT)
    if (error) throw new Error(`reading runs: ${error.message}`)
    if (!runs || runs.length === 0) return { ok: true, runs: [] }

    // At most 30 runs of 20 tool calls (MAX_TOOL_CALLS_PER_RUN): one page.
    const { data: calls, error: callsError } = await db.from('agent_tool_calls')
      .select('run_id, tool, ok, error_code, duration_ms, created_at')
      .in('run_id', runs.map((run) => run.id))
      .order('created_at')
      .order('id')
    if (callsError) throw new Error(`reading tool calls: ${callsError.message}`)
    const byRun = new Map()
    for (const call of calls || []) {
      if (!byRun.has(call.run_id)) byRun.set(call.run_id, [])
      byRun.get(call.run_id).push({ tool: call.tool, ok: call.ok === true, error_code: call.error_code ?? null, duration_ms: call.duration_ms ?? null })
    }

    return {
      ok: true,
      runs: runs.map((run) => ({
        id: run.id,
        trigger: run.trigger,
        status: run.status,
        error_code: run.error_code ?? null,
        started_at: run.started_at,
        finished_at: run.finished_at ?? null,
        cost_cents: run.cost_cents,
        emailed_count: run.emailed_count ?? null,
        skipped_recipients: run.skipped_recipients ?? null,
        failed_recipients: run.failed_recipients ?? null,
        // Whether the run made a brief (it may since have been cleared).
        has_brief: BRIEF_STATUSES.includes(run.brief_status),
        calls: byRun.get(run.id) || [],
      })),
    }
  } catch (err) {
    logError(SCOPE, 'history: read failed', { err, agentId: agent.id })
    return { ok: false, code: 'failed' }
  }
}

/**
 * BRIEFRESEND.1 — send a run's stored brief again to one person on the job's
 * list. No model is called and nothing on the run changes: the brief is the
 * one already kept. The run is read only together with this agent's job, so
 * a run of another job or agent is `not_found`. The organisation's Agent
 * access switch is read again, as a run would read it.
 *
 * @param {object} db service-role client
 * @param {{ agent: object, studio: object, jobId: string, runId: string, profileId: string, deps?: object }} args
 * @returns {Promise<{ ok: true, full_name: string | null } | { ok: false, code: 'not_found' | 'run_not_found' | 'no_brief' | 'agent_access_off' | 'not_on_list' | 'send_failed' | 'failed' }>}
 */
export async function resendBrief(db, { agent, studio, jobId, runId, profileId, deps }) {
  try {
    const job = await findLiveJob(db, agent, jobId)
    if (!job) return { ok: false, code: 'not_found' }
    if (!isId(runId)) return { ok: false, code: 'run_not_found' }

    const { data: run, error } = await db.from('agent_runs')
      .select('id, brief_status, result')
      .eq('id', runId)
      .eq('job_id', job.id)
      .eq('agent_id', agent.id)
      .maybeSingle()
    if (error) throw new Error(`reading the run: ${error.message}`)
    if (!run) return { ok: false, code: 'run_not_found' }
    if (!run.result || !BRIEF_STATUSES.includes(run.brief_status)) return { ok: false, code: 'no_brief' }

    if (!(await agentAccessOn(db, studio.organization_id))) return { ok: false, code: 'agent_access_off' }

    return await sendBriefToOne(db, { run, doc: run.result, job, studio, profileId, deps })
  } catch (err) {
    logError(SCOPE, 'resend: failed', { err, agentId: agent.id })
    return { ok: false, code: 'failed' }
  }
}
