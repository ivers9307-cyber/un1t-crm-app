// MCPAGENT.2 — when an agent job is due, and who gets to run it (spec 2.4).
//
// A job has a wall-clock time at its agent's studio and the ISO weekdays it
// runs on. Every 5 minutes the run-agent-jobs cron asks, for each job: on the
// studio's clock, is it time, is it too late, has today's run already been
// taken?
//
// THE CLAIM. A scheduled run's agent_runs row IS the claim for its
// (job, studio-local date): mig 889's unique index agent_runs_schedule_claim
// lets exactly one insert through. Two cron passes that overlap both try the
// insert and one is answered 23505; nothing here reads first and writes
// second. A retry is the same idea as an update: it moves a `failed` row back
// to `running` only where the row still has the attempts count this pass
// read, so the second pass updates nothing.
//
// A RUN THAT DIED. A function that times out or is replaced by a deploy
// leaves its row `running` for ever. Each pass first marks any `running` row
// older than STALE_RUNNING_MINUTES `failed` (`timed_out`); the same pass then
// sees a failed run and retries it, at most MAX_SCHEDULED_ATTEMPTS in all and
// only while the job is still inside its late window. finishRun writes only
// to a row that is still `running`, so a run that was swept and then came
// back to life cannot overwrite what replaced it.
//
// A RETRY ADDS, AND DOES NOT ASK TWICE. One row can be attempted three times.
// Its cost_cents and token counts are the sum over every attempt: claimRetry
// answers what the row already holds and finishRun writes that plus this
// attempt (the caller hands the earlier values in; finishRun never reads
// first). A failed row that holds a brief is a brief that was not delivered:
// claimRetry answers it (`result`, `brief_status`) so the caller can send it
// again without asking the model again.
//
// ZONES. All of it is on the studio's own clock (locations.timezone), through
// @/lib/location-time. Lateness is measured in real minutes from the instant
// the job's local time happens, so the start window is one unbroken stretch
// on the 23-hour and the 25-hour day alike.
//
// MIDNIGHT. A job is judged by its most recent occurrence: today's once its
// time has come, otherwise yesterday's while that is still inside its late
// window. So a 23:57 job is started by the 00:00 pass, for yesterday's date,
// and a 22:00 job keeps its whole window across midnight.
//
// A JOB'S SCHEDULE HAS A START. agent_jobs.schedule_from is set when the job
// is created, switched back on, or its time or days change. An occurrence due
// before it is neither run nor recorded as missed: a job made at 14:00 for
// 07:00 first runs tomorrow.
//
// RUN NOW. A request no pass took within RUN_REQUEST_MAX_AGE_MINUTES is
// cleared at the start of the next pass, so it can never fire days later.
//
// Not handled: a late-evening job whose whole late window passes after
// midnight with no pass at all (the cron was down for 3 hours) is not
// recorded as missed; by then the job is judged by the new day's time.

import { addDaysISO, instantToZonedParts, zonedWallClockToInstant, zoneOfLocation } from '@/lib/location-time'
import { logError, logWarn } from '@/lib/log'
import {
  AGENT_JOB_COLUMNS, BRIEF_STATUSES, LATE_LIMIT_MINUTES, MAX_SCHEDULED_ATTEMPTS, RUN_REQUEST_MAX_AGE_MINUTES,
  STALE_RUNNING_MINUTES, STUDIO_AGENT_COLUMNS,
} from './constants'

const SCOPE = 'studio-agents/schedule'
const MINUTE_MS = 60_000
const PAGE_SIZE = 1000
/** Ids per `.in()`: well under the row cap and the URL length limit. */
const ID_CHUNK = 100
const UNIQUE_VIOLATION = '23505'

/** What a pass needs of a run row. Never `result`: a stored brief is large and is not the pass's to read. */
export const RUN_CLAIM_COLUMNS = [
  'id', 'job_id', 'agent_id', 'organization_id', 'location_id', 'local_date', 'trigger', 'requested_by', 'status',
  'attempts', 'error_code', 'started_at',
].join(', ')

/**
 * What a retry also needs of the row it took back: what earlier attempts
 * spent, and the brief if one is stored (a brief that was never delivered).
 */
const RUN_RETRY_COLUMNS = `${RUN_CLAIM_COLUMNS}, model, input_tokens, output_tokens, cost_cents, result, brief_status`

/** What the pass reads of a job immediately before it runs it. */
const JOB_NOW_COLUMNS = 'id, enabled, removed_at, run_requested_at, run_requested_by'

/** The studio columns a run and its delivery need. No embed, no profiles. */
const STUDIO_COLUMNS = 'id, name, organization_id, timezone, features, active'

/** A read (or the sweep) the pass cannot do without failed. The pass answers `ok: false`. */
export class ScheduleReadError extends Error {
  constructor(what, cause) {
    super(`${what}: ${cause?.message || 'unknown error'}`)
    this.name = 'ScheduleReadError'
    this.cause = cause
  }
}

const iso = (ms) => new Date(ms).toISOString()

// ── When ────────────────────────────────────────────────────────────────────

/**
 * The instant a job's local time happens on `localDate` in `zone`, or null
 * for a time that cannot be read. A time inside the spring-forward gap does
 * not exist that day: it counts as the first instant after the gap.
 */
function dueInstantMs(localDate, localTime, zone) {
  const t = /^(\d{2}):(\d{2})/.exec(String(localTime ?? ''))
  if (!t) return null
  const wantMinute = Number(t[1]) * 60 + Number(t[2])
  const ms = zonedWallClockToInstant(localDate, localTime, zone)
  if (ms === null) return null

  const there = instantToZonedParts(ms, zone)
  if (there.dateKey === localDate && there.minuteOfDay === wantMinute) return ms

  // The helper answered an instant BEFORE the gap (its wall clock reads
  // earlier than the time asked for). Walk forward a minute at a time to the
  // first minute whose wall clock has reached it. No real gap is over 2 hours.
  const from = Math.floor(ms / MINUTE_MS) * MINUTE_MS
  for (let step = 1; step <= 180; step += 1) {
    const candidate = from + step * MINUTE_MS
    const p = instantToZonedParts(candidate, zone)
    if (p.dateKey > localDate || (p.dateKey === localDate && p.minuteOfDay >= wantMinute)) return candidate
  }
  return ms
}

/** A job's occurrence on one studio-local date, as it stands at `nowMs`. */
function occurrenceOn(localDate, isoWeekday, job, zone, nowMs) {
  const dueMs = dueInstantMs(localDate, job?.local_time, zone)
  return { localDate, isoWeekday, dueMs, minutesLate: dueMs === null ? null : Math.floor((nowMs - dueMs) / MINUTE_MS) }
}

/**
 * The occurrence a pass at `nowMs` judges: today's once its time has come;
 * otherwise yesterday's while that is still inside its late window; otherwise
 * today's, which is still to come.
 */
function currentOccurrence({ job, zone, nowMs }) {
  const now = instantToZonedParts(nowMs, zone)
  const today = occurrenceOn(now.dateKey, now.weekday, job, zone, nowMs)
  if (today.minutesLate === null || today.minutesLate >= 0) return today
  const yesterday = occurrenceOn(addDaysISO(now.dateKey, -1), ((now.weekday + 5) % 7) + 1, job, zone, nowMs)
  if (yesterday.minutesLate !== null && yesterday.minutesLate >= 0 && yesterday.minutesLate <= LATE_LIMIT_MINUTES) return yesterday
  return today
}

/**
 * Where a job stands right now on its studio's clock: its most recent
 * occurrence at or before now, while that is within reach. Pure.
 * @param {{ job: { local_time: string }, zone: string, nowMs: number }} args
 * @returns {{ localDate: string, isoWeekday: number, minutesLate: number | null }}
 *   `localDate` is the studio date of the occurrence judged: today once the
 *   job's time has come, yesterday while yesterday's occurrence is at most
 *   LATE_LIMIT_MINUTES old and today's has not come, otherwise today.
 *   `isoWeekday` is that date's, 1 (Monday) to 7 (Sunday). `minutesLate` is
 *   whole real minutes since that occurrence (negative before it), or null
 *   when the job's time cannot be read.
 */
export function dueState({ job, zone, nowMs }) {
  const { localDate, isoWeekday, minutesLate } = currentOccurrence({ job, zone, nowMs })
  return { localDate, isoWeekday, minutesLate }
}

/**
 * What a pass should do about a job's scheduled run for the occurrence
 * dueState judges. Pure.
 *   start  enabled, the occurrence's day is one of its days, 0 to 180 minutes late, no run yet
 *   retry  the occurrence's run failed, fewer than 3 attempts, still inside the window
 *   miss   more than 180 minutes late with no run: record it, do not run
 *   done   the occurrence's run exists and there is nothing more to do to it
 *   wait   anything else (too early, not its day, switched off, or the
 *          occurrence was due before the job's `schedule_from`)
 * @param {{ job: object, zone: string, nowMs: number, existingRun?: { status: string, attempts: number } | null }} args
 * @returns {'start' | 'retry' | 'miss' | 'wait' | 'done'}
 */
export function scheduledDecision({ job, zone, nowMs, existingRun = null }) {
  const { isoWeekday, minutesLate, dueMs } = currentOccurrence({ job, zone, nowMs })
  const readable = typeof minutesLate === 'number'
  const inWindow = readable && minutesLate >= 0 && minutesLate <= LATE_LIMIT_MINUTES
  const enabled = job?.enabled === true
  // The job as it is now (made, switched back on, re-timed) began after this
  // occurrence was due: it is not this job's to run, retry or miss.
  const fromMs = Date.parse(job?.schedule_from ?? '')
  const predates = readable && Number.isFinite(fromMs) && dueMs < fromMs

  if (existingRun) {
    const retryable = existingRun.status === 'failed' && Number(existingRun.attempts) < MAX_SCHEDULED_ATTEMPTS
    return retryable && inWindow && enabled && !predates ? 'retry' : 'done'
  }
  if (!enabled || !readable || predates) return 'wait'
  if (!Array.isArray(job.days) || !job.days.map(Number).includes(isoWeekday)) return 'wait'
  if (inWindow) return 'start'
  return minutesLate > LATE_LIMIT_MINUTES ? 'miss' : 'wait'
}

// ── The pass's reads ────────────────────────────────────────────────────────

async function readPages(what, query) {
  const rows = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await query().range(from, from + PAGE_SIZE - 1)
    if (error) throw new ScheduleReadError(what, error)
    rows.push(...(data || []))
    if (!data || data.length < PAGE_SIZE) return rows
  }
}

async function readByIds(what, ids, query) {
  const rows = []
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const chunk = ids.slice(i, i + ID_CHUNK)
    rows.push(...await readPages(what, () => query(chunk)))
  }
  return rows
}

const distinct = (values) => [...new Set(values.filter(Boolean))]

/**
 * Every live, enabled job of a live, enabled agent at an active studio, with
 * where it stands now and the scheduled run of the occurrence judged (today's,
 * or yesterday's for a late-evening job just after midnight) if there is one.
 * @param {object} db service-role client
 * @param {number} nowMs
 * @returns {Promise<Array<{ job: object, agent: object, studio: object, zone: string, today: string,
 *   state: { localDate: string, isoWeekday: number, minutesLate: number | null },
 *   existingRun: object | null, decision: 'start' | 'retry' | 'miss' | 'wait' | 'done' }>>}
 *   in job id order. `today` is the studio's date now (a manual run's date);
 *   `state.localDate` is the date of the occurrence judged, and the run is
 *   looked up by it. A job with `run_requested_at` set is a run-now request,
 *   whatever its decision.
 * @throws {ScheduleReadError} a read failed: the pass must not go on as if there were no jobs
 */
export async function readDueWork(db, nowMs) {
  const jobs = await readPages('agent_jobs read failed', () => db.from('agent_jobs')
    .select(AGENT_JOB_COLUMNS)
    .is('removed_at', null)
    .eq('enabled', true)
    .order('id'))
  if (jobs.length === 0) return []

  const agents = await readByIds('studio_agents read failed', distinct(jobs.map((j) => j.agent_id)), (ids) => db.from('studio_agents')
    .select(STUDIO_AGENT_COLUMNS)
    .in('id', ids)
    .is('removed_at', null)
    .eq('enabled', true)
    .order('id'))
  const agentById = new Map(agents.map((a) => [a.id, a]))

  const studios = await readByIds('locations read failed', distinct(agents.map((a) => a.location_id)), (ids) => db.from('locations')
    .select(STUDIO_COLUMNS)
    .in('id', ids)
    .order('id'))
  const studioById = new Map(studios.map((s) => [s.id, s]))

  const entries = []
  for (const job of jobs) {
    const agent = agentById.get(job.agent_id)
    const studio = agent ? studioById.get(agent.location_id) : null
    if (!agent || !studio || studio.active !== true) continue
    const zone = zoneOfLocation(studio)
    entries.push({ job, agent, studio, zone, today: instantToZonedParts(nowMs, zone).dateKey, state: dueState({ job, zone, nowMs }) })
  }
  if (entries.length === 0) return []

  // The scheduled run of each job's occurrence. Studios in different zones
  // can be on different dates, and a late-evening job is on yesterday's just
  // after midnight, so the read takes every date in play and each job is
  // matched on its own occurrence's date.
  const dates = distinct(entries.map((e) => e.state.localDate))
  const runs = await readByIds('agent_runs read failed', entries.map((e) => e.job.id), (ids) => db.from('agent_runs')
    .select(RUN_CLAIM_COLUMNS)
    .eq('trigger', 'schedule')
    .in('job_id', ids)
    .in('local_date', dates)
    .order('id'))
  const runByClaim = new Map(runs.map((r) => [`${r.job_id}|${r.local_date}`, r]))

  return entries.map((e) => {
    const existingRun = runByClaim.get(`${e.job.id}|${e.state.localDate}`) || null
    return { ...e, existingRun, decision: scheduledDecision({ job: e.job, zone: e.zone, nowMs, existingRun }) }
  })
}

/**
 * A job's switch, removal and run-now request as they are NOW. The pass reads
 * its work once and may reach a job minutes later: it reads this immediately
 * before it claims, so a job removed or switched off in between is not run.
 * @returns {Promise<{ id: string, enabled: boolean, removed_at: string | null, run_requested_at: string | null,
 *   run_requested_by: string | null } | null>} null when there is no such job
 * @throws when the read fails
 */
export async function readJobNow(db, jobId) {
  const { data, error } = await db.from('agent_jobs').select(JOB_NOW_COLUMNS).eq('id', jobId).maybeSingle()
  if (error) throw new Error(`job not read before its run: ${error.message}`)
  return data || null
}

// ── Run-now requests that were never taken ──────────────────────────────────

/** Whether a run-now request stamped at `requestedAt` may still be run at `nowMs`. */
export function requestIsLive(requestedAt, nowMs) {
  const at = Date.parse(requestedAt ?? '')
  return Number.isFinite(at) && nowMs - at <= RUN_REQUEST_MAX_AGE_MINUTES * MINUTE_MS
}

/**
 * Clear every run-now request older than RUN_REQUEST_MAX_AGE_MINUTES, on any
 * job (live, switched off or removed), so a request no pass could take never
 * fires days later. One conditional update on the stored value itself: a
 * request made a moment ago is newer than the cutoff and is not touched.
 * @returns {Promise<number>} requests cleared
 * @throws {ScheduleReadError}
 */
export async function clearStaleRequests(db, nowMs) {
  const cutoff = iso(nowMs - RUN_REQUEST_MAX_AGE_MINUTES * MINUTE_MS)
  const { data, error } = await db.from('agent_jobs')
    .update({ run_requested_at: null, run_requested_by: null })
    .lt('run_requested_at', cutoff)
    .select('id')
  if (error) throw new ScheduleReadError('stale run-now requests not cleared', error)
  const cleared = Array.isArray(data) ? data.length : 0
  if (cleared > 0) logWarn(SCOPE, 'run-now requests no pass took in time were dropped', { cleared, jobIds: data.map((j) => j.id) })
  return cleared
}

// ── The sweep ───────────────────────────────────────────────────────────────

/**
 * Mark every `running` row that started more than STALE_RUNNING_MINUTES ago
 * `failed` (`timed_out`): its function died. Conditional on the row still
 * being `running`. Nothing else on the row is touched: what earlier attempts
 * spent stays, and so does a stored brief.
 * @returns {Promise<number>} rows swept
 * @throws {ScheduleReadError}
 */
export async function sweepStaleRuns(db, nowMs) {
  const cutoff = iso(nowMs - STALE_RUNNING_MINUTES * MINUTE_MS)
  const { data, error } = await db.from('agent_runs')
    .update({ status: 'failed', error_code: 'timed_out', finished_at: iso(nowMs) })
    .eq('status', 'running')
    .lt('started_at', cutoff)
    .select('id')
  if (error) throw new ScheduleReadError('stale run sweep failed', error)
  const swept = Array.isArray(data) ? data.length : 0
  if (swept > 0) logWarn(SCOPE, 'runs that never finished were marked failed (timed_out)', { swept, runIds: data.map((r) => r.id) })
  return swept
}

// ── Claims ──────────────────────────────────────────────────────────────────

const runRow = ({ job, agent, localDate, nowMs }, over) => ({
  job_id: job.id,
  agent_id: agent.id,
  organization_id: agent.organization_id,
  location_id: agent.location_id,
  local_date: localDate,
  attempts: 1,
  started_at: iso(nowMs),
  ...over,
})

/**
 * Claim today's scheduled run by inserting its row.
 * @param {object} db
 * @param {{ job: { id: string }, agent: { id: string, organization_id: string, location_id: string }, localDate: string, nowMs?: number }} args
 * @returns {Promise<object | null>} the `running` row, or null when another pass already holds the day
 * @throws when the insert failed for any other reason
 */
export async function claimScheduledRun(db, { job, agent, localDate, nowMs = Date.now() }) {
  const { data, error } = await db.from('agent_runs')
    .insert(runRow({ job, agent, localDate, nowMs }, { trigger: 'schedule', status: 'running' }))
    .select(RUN_CLAIM_COLUMNS)
    .single()
  if (error?.code === UNIQUE_VIOLATION) return null
  if (error) throw new Error(`scheduled run claim failed: ${error.message}`)
  return data
}

/**
 * Take a failed scheduled run back for another attempt. The update lands only
 * where the row is still `failed` with the attempts count this pass read.
 * @param {object} db
 * @param {{ id: string, attempts: number, error_code?: string | null }} run the row as read
 * @param {number} [nowMs]
 * @returns {Promise<object | null>} the row, `running` again, with what it held before this
 *   attempt: `cost_cents`, `input_tokens`, `output_tokens` and `model` (hand them to
 *   finishRun as `prior`), the `error_code` it failed with, and `result` and
 *   `brief_status` when a brief is stored. Null when another pass took it.
 */
export async function claimRetry(db, run, nowMs = Date.now()) {
  const { data, error } = await db.from('agent_runs')
    .update({ status: 'running', attempts: run.attempts + 1, started_at: iso(nowMs), finished_at: null, error_code: null })
    .eq('id', run.id)
    .eq('status', 'failed')
    .eq('attempts', run.attempts)
    .select(RUN_RETRY_COLUMNS)
  if (error) throw new Error(`run retry claim failed: ${error.message}`)
  const row = data?.[0]
  // The update cleared error_code. A failed row at this attempts count cannot
  // have changed since it was read, so the code read then is the one it held.
  return row ? { ...row, error_code: run.error_code ?? null } : null
}

/**
 * Record that an occurrence's run was not started because the job was too late.
 * @returns {Promise<boolean>} true when this call recorded it; false when the day already has a row
 */
export async function recordMiss(db, { job, agent, localDate, nowMs = Date.now() }) {
  const { error } = await db.from('agent_runs')
    .insert(runRow({ job, agent, localDate, nowMs }, { trigger: 'schedule', status: 'missed', finished_at: iso(nowMs) }))
  if (error?.code === UNIQUE_VIOLATION) return false
  if (error) throw new Error(`missed run not recorded: ${error.message}`)
  return true
}

/**
 * Take a run-now request. The request is cleared only where it still holds
 * the value this pass read, and the `manual` run is inserted only if that
 * cleared it: two passes cannot both run one request, and a newer request is
 * not swallowed by a pass that read the older one. A manual run is not a
 * claim on the day: it never blocks the scheduled run.
 * @param {object} db
 * @param {{ job: { id: string, run_requested_at: string, run_requested_by: string | null }, agent: object, localDate: string, nowMs?: number }} args
 *   `localDate` is today at the studio (readDueWork's `today`), not the date of the scheduled occurrence.
 * @returns {Promise<object | null>} the `running` row, or null when there was no request left to take
 */
export async function claimManualRun(db, { job, agent, localDate, nowMs = Date.now() }) {
  if (!job?.run_requested_at) return null
  const { data: cleared, error: clearError } = await db.from('agent_jobs')
    .update({ run_requested_at: null, run_requested_by: null })
    .eq('id', job.id)
    .eq('run_requested_at', job.run_requested_at)
    .select('id')
  if (clearError) throw new Error(`manual run request not taken: ${clearError.message}`)
  if (!cleared?.length) return null

  const { data, error } = await db.from('agent_runs')
    .insert(runRow({ job, agent, localDate, nowMs }, { trigger: 'manual', status: 'running', requested_by: job.run_requested_by ?? null }))
    .select(RUN_CLAIM_COLUMNS)
    .single()
  if (!error) return data

  // The request is gone and no run stands for it: put it back so the next
  // pass tries again, unless somebody has asked again in the meantime.
  const { error: restoreError } = await db.from('agent_jobs')
    .update({ run_requested_at: job.run_requested_at, run_requested_by: job.run_requested_by ?? null })
    .eq('id', job.id)
    .is('run_requested_at', null)
  if (restoreError) logError(SCOPE, 'a run-now request was lost: its run was not written and it could not be put back', { err: restoreError, jobId: job.id })
  throw new Error(`manual run not written: ${error.message}`)
}

// ── The end of a run ────────────────────────────────────────────────────────

const count = (value) => Number(value) || 0

/**
 * Stamp how a run ended. Writes only to a row that is still `running`, so a
 * run the sweep already failed (and perhaps retried) is not overwritten.
 * Never throws: tried twice, then logged. A row left `running` is swept.
 *
 * The cost and the token counts written are `prior` plus this attempt, so the
 * row holds the sum over all its attempts. `prior` is handed in (the row
 * claimRetry answered); nothing is read here.
 * @param {object} db
 * @param {string} runId
 * @param {{ status: string, error_code?: string | null, model?: string | null, input_tokens?: number, output_tokens?: number,
 *   cost_cents?: number, doc?: object | null, brief_status?: string | null, emailed?: number | null, skipped?: number | null,
 *   failedRecipients?: number | null }} outcome
 *   The tokens and the cost are THIS attempt's. `doc` is stored as `result`, and `brief_status` beside it: the status
 *   the brief had when it was built (taken from `status` when that is one a brief can have). `emailed`, `skipped` and
 *   `failedRecipients` are the delivery's counts (null when nothing was delivered).
 * @param {{ nowMs?: number, prior?: { model?: string | null, input_tokens?: number, output_tokens?: number, cost_cents?: number } | null }} [opts]
 *   `prior` is what the row held before this attempt; leave it out for a first attempt.
 * @returns {Promise<boolean>} whether the row was stamped
 */
export async function finishRun(db, runId, outcome, { nowMs = Date.now(), prior = null } = {}) {
  const doc = outcome.doc ?? null
  const briefStatus = outcome.brief_status ?? (BRIEF_STATUSES.includes(outcome.status) ? outcome.status : null)
  const patch = {
    status: outcome.status,
    error_code: outcome.error_code ?? null,
    model: outcome.model ?? prior?.model ?? null,
    input_tokens: count(prior?.input_tokens) + count(outcome.input_tokens),
    output_tokens: count(prior?.output_tokens) + count(outcome.output_tokens),
    cost_cents: count(prior?.cost_cents) + count(outcome.cost_cents),
    result: doc,
    brief_status: doc ? briefStatus : null,
    emailed_count: outcome.emailed ?? null,
    skipped_recipients: outcome.skipped ?? null,
    failed_recipients: outcome.failedRecipients ?? null,
    finished_at: iso(nowMs),
  }

  let lastError = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let res
    try {
      res = await db.from('agent_runs').update(patch).eq('id', runId).eq('status', 'running').select('id')
    } catch (err) {
      res = { data: null, error: err }
    }
    if (res.error) { lastError = res.error; continue }
    if (res.data?.length) return true
    logWarn(SCOPE, 'run was no longer running when it finished; its outcome was not written', { runId, status: outcome.status })
    return false
  }
  logError(SCOPE, 'run outcome not stamped; the row stays running until the sweep', { err: lastError, runId, status: outcome.status })
  return false
}
