// MCPAGENT.2 — the 5-minute pass that runs agent jobs.
//
// WHAT IT MUST DO:
//   • refuse without CRON_SECRET (401, nothing read, nothing stamped);
//   • answer 500 and NOT stamp when it could not read its work (the sweep, or
//     the job, agent, studio or run reads);
//   • run-now requests first, then the day's scheduled runs; a run that
//     produced a brief is delivered, then stamped;
//   • the brief_ready push goes AFTER the stamp and only for a run the Briefs
//     page will serve (MCPAGENT.4): never for a failed run, a quiet empty day
//     or a row that was not stamped;
//   • one job failing (its run throws, its delivery throws) never stops the
//     next, and is not a failed pass;
//   • stop starting runs once the budget is spent, leaving the rest unclaimed.
//
// The scheduling rules themselves are pinned in
// src/lib/studio-agents/schedule.test.js; here the real schedule module runs
// against the in-memory tables, and only the run and the delivery are stubs.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/cron-heartbeat', () => ({ stampHeartbeat: vi.fn(async () => {}) }))
vi.mock('@/lib/studio-agents/run-job', () => ({ runAgentJob: vi.fn() }))
vi.mock('@/lib/studio-agents/deliver', () => ({ deliverBrief: vi.fn() }))
vi.mock('@/lib/studio-agents/brief-push', () => ({ pushBriefReady: vi.fn() }))
vi.mock('@/lib/studio-agents/tool-door', () => ({ agentAccessOn: vi.fn() }))
vi.mock('@/lib/log', async (importOriginal) => ({
  ...(await importOriginal()), logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn(),
}))

import { GET, maxDuration } from './route'
import { createServerClient } from '@/lib/supabase'
import { stampHeartbeat } from '@/lib/cron-heartbeat'
import { runAgentJob } from '@/lib/studio-agents/run-job'
import { deliverBrief } from '@/lib/studio-agents/deliver'
import { pushBriefReady } from '@/lib/studio-agents/brief-push'
import { BRIEF_VISIBLE_STATUSES } from '@/lib/studio-agents/briefs'
import { logError } from '@/lib/log'
import { agentAccessOn } from '@/lib/studio-agents/tool-door'
import { CRON_BUDGET_MS } from '@/lib/studio-agents/constants'
import {
  ADMIN, AGENT, JOB, JOB_2, NY_AGENT, NY_JOB, ORG, STUDIO, jobRow, runRow, scheduleWorld,
} from '@/lib/studio-agents/schedule.test-helpers'

const NOW = Date.parse('2026-12-01T07:00:20Z') // Tuesday, 07:00 in Dublin
const MIN = 60_000
const JOB_3 = '10000000-0000-4000-8000-000000000004'

const req = (secret = 'shh') =>
  new Request('https://x.test/api/cron/run-agent-jobs', { headers: { authorization: `Bearer ${secret}` } })

const DOC = { kind: 'todays_classes', title: 'Today at Test Studio', empty: false, items: [{ id: 'c1', title: '07:00 Strength', meta: [], advice: null }] }
const outcome = (over = {}) => ({
  status: 'ok', error_code: null, doc: DOC, model: 'claude-sonnet-5-5', input_tokens: 900, output_tokens: 120, cost_cents: 0.6, ...over,
})

function use(db) {
  createServerClient.mockReturnValue(db)
  return db
}
const runsOf = (db, jobId) => db.tables.agent_runs.filter((r) => r.job_id === jobId)

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  process.env.CRON_SECRET = 'shh'
  runAgentJob.mockResolvedValue(outcome())
  deliverBrief.mockResolvedValue({ emailed: 2, skipped: 1, failed: 0, attempted: true })
  pushBriefReady.mockResolvedValue({ pushed: 2, skipped: 0 })
  agentAccessOn.mockResolvedValue(true)
})
afterEach(() => vi.useRealTimers())

describe('GET /api/cron/run-agent-jobs', () => {
  it('declares its duration', () => {
    expect(maxDuration).toBe(300)
  })

  it('401 without the secret: nothing read, nothing stamped', async () => {
    const db = use(scheduleWorld())
    const res = await GET(req('wrong'))
    expect(res.status).toBe(401)
    expect(db.calls).toEqual([])
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })

  it('a due job: claimed, run, delivered, stamped', async () => {
    const db = use(scheduleWorld())
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      success: true,
      data: { started: 1, retried: 0, missed: 0, manual: 0, failed: 0, skipped_budget: 0, skipped_off: 0, expired_requests: 0 },
    })

    const [run] = db.tables.agent_runs
    expect(run).toMatchObject({
      job_id: JOB, agent_id: AGENT, location_id: STUDIO, local_date: '2026-12-01', trigger: 'schedule', status: 'ok', attempts: 1,
      model: 'claude-sonnet-5-5', input_tokens: 900, output_tokens: 120, cost_cents: 0.6, result: DOC, brief_status: 'ok', emailed_count: 2,
      skipped_recipients: 1, failed_recipients: 0,
    })
    expect(run.finished_at).toBeTruthy()

    const runArgs = runAgentJob.mock.calls[0][1]
    expect(runArgs.run).toMatchObject({ id: run.id, agent_id: AGENT, local_date: '2026-12-01' })
    expect(runArgs.job).toMatchObject({ id: JOB, kind: 'todays_classes' })
    const sent = deliverBrief.mock.calls[0][1]
    expect(sent.run.id).toBe(run.id)
    expect(sent.doc).toBe(DOC)
    expect(sent.job).toMatchObject({ id: JOB, send_when_empty: false })
    expect(sent.studio).toMatchObject({ id: STUDIO, name: 'Test Studio', features: {} })

    expect(stampHeartbeat).toHaveBeenCalledTimes(1)
    expect(stampHeartbeat.mock.calls[0][0]).toBe('run-agent-jobs')
  })

  it('nothing due is a clean pass and stamps', async () => {
    vi.setSystemTime(Date.parse('2026-12-01T05:00:00Z'))
    const db = use(scheduleWorld())
    const res = await GET(req())
    expect((await res.json()).data).toEqual({ started: 0, retried: 0, missed: 0, manual: 0, failed: 0, skipped_budget: 0, skipped_off: 0, expired_requests: 0 })
    expect(runAgentJob).not.toHaveBeenCalled()
    expect(db.tables.agent_runs).toEqual([])
    expect(stampHeartbeat).toHaveBeenCalledTimes(1)
  })

  it('a second pass the same day does not run it again', async () => {
    use(scheduleWorld())
    await GET(req())
    vi.setSystemTime(NOW + 5 * MIN)
    const res = await GET(req())
    expect((await res.json()).data.started).toBe(0)
    expect(runAgentJob).toHaveBeenCalledTimes(1)
    expect(deliverBrief).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['agent_jobs', 'select'],
    ['studio_agents', 'select'],
    ['locations', 'select'],
    ['agent_runs', 'select'],
    ['agent_runs', 'update'], // the stale sweep
    ['agent_jobs', 'update'], // run-now requests nobody took
  ])('a failed %s %s answers 500 and does not stamp', async (table, op) => {
    use(scheduleWorld({ errors: { [table]: { [op]: { message: 'boom: secret detail' } } } }))
    const res = await GET(req())
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(JSON.stringify(body)).not.toMatch(/secret detail/)
    expect(runAgentJob).not.toHaveBeenCalled()
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })

  it('one failing job does not stop the next, and is not a failed pass', async () => {
    const db = use(scheduleWorld({ jobs: [jobRow(JOB, AGENT), jobRow(JOB_2, AGENT), jobRow(JOB_3, AGENT)] }))
    runAgentJob
      .mockRejectedValueOnce(new Error('kaboom'))
      .mockResolvedValueOnce(outcome({ status: 'failed', error_code: 'gather_failed', doc: null }))
      .mockResolvedValueOnce(outcome())

    const res = await GET(req())
    expect(res.status).toBe(200)
    expect((await res.json()).data).toEqual({ started: 3, retried: 0, missed: 0, manual: 0, failed: 2, skipped_budget: 0, skipped_off: 0, expired_requests: 0 })
    expect(runsOf(db, JOB)[0]).toMatchObject({ status: 'failed', error_code: 'run_error', result: null })
    expect(runsOf(db, JOB)[0].finished_at).toBeTruthy()
    expect(runsOf(db, JOB_2)[0]).toMatchObject({ status: 'failed', error_code: 'gather_failed', emailed_count: null })
    expect(runsOf(db, JOB_3)[0]).toMatchObject({ status: 'ok', emailed_count: 2 })
    // No brief, no delivery.
    expect(deliverBrief).toHaveBeenCalledTimes(1)
    expect(stampHeartbeat).toHaveBeenCalledTimes(1)
  })

  it('a claim that cannot be written is counted and the next job still runs', async () => {
    let first = true
    const db = use(scheduleWorld({
      jobs: [jobRow(JOB, AGENT), jobRow(JOB_2, AGENT)],
      errors: { agent_runs: { insert: () => (first ? ((first = false), { code: '57014', message: 'timeout' }) : null) } },
    }))
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect((await res.json()).data).toMatchObject({ started: 1, failed: 1 })
    expect(runsOf(db, JOB)).toEqual([])
    expect(runsOf(db, JOB_2)[0].status).toBe('ok')
  })

  it('a delivery that throws fails the run but keeps the brief', async () => {
    const db = use(scheduleWorld({ jobs: [jobRow(JOB, AGENT), jobRow(JOB_2, AGENT)] }))
    deliverBrief.mockRejectedValueOnce(new Error('recipients unreadable'))
    const res = await GET(req())
    expect((await res.json()).data).toMatchObject({ started: 2, failed: 1 })
    expect(runsOf(db, JOB)[0]).toMatchObject({
      status: 'failed', error_code: 'delivery_failed', result: DOC, brief_status: 'ok', emailed_count: null, skipped_recipients: null,
      failed_recipients: null, cost_cents: 0.6,
    })
    expect(runsOf(db, JOB_2)[0]).toMatchObject({ status: 'ok', emailed_count: 2 })
  })

  it('a failed scheduled run is retried on the next pass, and a third failure is the last', async () => {
    const db = use(scheduleWorld())
    runAgentJob.mockResolvedValue(outcome({ status: 'failed', error_code: 'run_error', doc: null }))

    const first = await (await GET(req())).json()
    expect(first.data).toMatchObject({ started: 1, retried: 0, failed: 1 })
    for (const minutes of [5, 10, 15, 20]) {
      vi.setSystemTime(NOW + minutes * MIN)
      await GET(req())
    }
    expect(runAgentJob).toHaveBeenCalledTimes(3)
    expect(db.tables.agent_runs).toHaveLength(1)
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'failed', attempts: 3 })
  })

  it('a run that died is swept and retried in the same pass', async () => {
    const stale = runRow({ started_at: new Date(NOW - 12 * MIN).toISOString() })
    const db = use(scheduleWorld({ runs: [stale] }))
    const res = await GET(req())
    expect((await res.json()).data).toMatchObject({ started: 0, retried: 1, failed: 0 })
    expect(db.tables.agent_runs).toHaveLength(1)
    expect(db.tables.agent_runs[0]).toMatchObject({ id: stale.id, status: 'ok', attempts: 2, error_code: null, result: DOC })
    expect(runAgentJob.mock.calls[0][1].run).toMatchObject({ id: stale.id, agent_id: AGENT, local_date: '2026-12-01' })
  })

  it('a job more than 3 hours late is recorded as missed, not run', async () => {
    vi.setSystemTime(Date.parse('2026-12-01T10:05:00Z'))
    const db = use(scheduleWorld())
    const res = await GET(req())
    expect((await res.json()).data).toEqual({ started: 0, retried: 0, missed: 1, manual: 0, failed: 0, skipped_budget: 0, skipped_off: 0, expired_requests: 0 })
    expect(runAgentJob).not.toHaveBeenCalled()
    expect(db.tables.agent_runs[0]).toMatchObject({ job_id: JOB, trigger: 'schedule', status: 'missed', local_date: '2026-12-01' })
    expect(db.tables.agent_runs[0].finished_at).toBeTruthy()

    // And only once.
    vi.setSystemTime(Date.parse('2026-12-01T10:10:00Z'))
    expect((await (await GET(req())).json()).data.missed).toBe(0)
    expect(db.tables.agent_runs).toHaveLength(1)
  })

  it('run-now requests go first, as manual runs, and do not use up the scheduled run', async () => {
    const db = use(scheduleWorld({
      jobs: [
        jobRow(JOB, AGENT),
        jobRow(JOB_2, AGENT, { local_time: '07:00:00', run_requested_at: '2026-12-01T06:58:00.000Z', run_requested_by: ADMIN }),
      ],
    }))
    const res = await GET(req())
    expect((await res.json()).data).toEqual({ started: 2, retried: 0, missed: 0, manual: 1, failed: 0, skipped_budget: 0, skipped_off: 0, expired_requests: 0 })

    const order = runAgentJob.mock.calls.map(([, a]) => [a.job.id, a.run.trigger])
    expect(order).toEqual([[JOB_2, 'manual'], [JOB, 'schedule'], [JOB_2, 'schedule']])
    expect(runsOf(db, JOB_2).map((r) => [r.trigger, r.status, r.requested_by]).sort()).toEqual([
      ['manual', 'ok', ADMIN], ['schedule', 'ok', null],
    ])
    expect(db.tables.agent_jobs.find((j) => j.id === JOB_2)).toMatchObject({ run_requested_at: null, run_requested_by: null })
  })

  it('a run-now request runs outside the job\'s time, on the studio\'s date', async () => {
    // 02:00 UTC on 2 Dec is 21:00 on 1 Dec in New York.
    vi.setSystemTime(Date.parse('2026-12-02T02:00:00Z'))
    const db = use(scheduleWorld({
      jobs: [jobRow(NY_JOB, NY_AGENT, { days: [6], run_requested_at: '2026-12-02T01:58:00.000Z', run_requested_by: ADMIN })],
    }))
    const res = await GET(req())
    expect((await res.json()).data).toMatchObject({ started: 0, manual: 1 })
    expect(db.tables.agent_runs[0]).toMatchObject({ trigger: 'manual', local_date: '2026-12-01', status: 'ok' })
  })

  it('stops starting runs once the budget is spent and leaves the rest unclaimed', async () => {
    const db = use(scheduleWorld({ jobs: [jobRow(JOB, AGENT), jobRow(JOB_2, AGENT), jobRow(JOB_3, AGENT)] }))
    runAgentJob.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + CRON_BUDGET_MS / 2)
      return outcome()
    })
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect((await res.json()).data).toEqual({ started: 2, retried: 0, missed: 0, manual: 0, failed: 0, skipped_budget: 1, skipped_off: 0, expired_requests: 0 })
    expect(runsOf(db, JOB_3)).toEqual([])

    // The next pass picks it up.
    vi.setSystemTime(NOW + 5 * MIN)
    runAgentJob.mockResolvedValue(outcome())
    expect((await (await GET(req())).json()).data).toMatchObject({ started: 1, skipped_budget: 0, skipped_off: 0, expired_requests: 0 })
    expect(runsOf(db, JOB_3)[0].status).toBe('ok')
  })

  it('a skipped run (agent access off) stores no brief and sends nothing', async () => {
    const db = use(scheduleWorld())
    runAgentJob.mockResolvedValue(outcome({ status: 'skipped_off', error_code: 'agent_access_off', doc: null, model: null, input_tokens: 0, output_tokens: 0, cost_cents: 0 }))
    const res = await GET(req())
    expect((await res.json()).data).toMatchObject({ started: 1, failed: 0 })
    expect(deliverBrief).not.toHaveBeenCalled()
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'skipped_off', error_code: 'agent_access_off', result: null })
  })
})

describe('a retry adds its spend to the row (the sum over every attempt)', () => {
  it('a failed attempt that spent, then a retry that spent: the row holds both', async () => {
    const db = use(scheduleWorld())
    runAgentJob.mockResolvedValueOnce(outcome({ status: 'failed', error_code: 'run_error', doc: null }))
    await GET(req())
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'failed', attempts: 1, input_tokens: 900, output_tokens: 120, cost_cents: 0.6 })

    vi.setSystemTime(NOW + 5 * MIN)
    runAgentJob.mockResolvedValueOnce(outcome({ input_tokens: 1000, output_tokens: 200, cost_cents: 0.9 }))
    await GET(req())
    expect(db.tables.agent_runs).toHaveLength(1)
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'ok', attempts: 2, input_tokens: 1900, output_tokens: 320, cost_cents: 1.5 })
  })

  it('three failed attempts: the row holds all three', async () => {
    const db = use(scheduleWorld())
    runAgentJob.mockResolvedValue(outcome({ status: 'failed', error_code: 'gather_failed', doc: null, input_tokens: 100, output_tokens: 10, cost_cents: 0.25 }))
    for (const minutes of [0, 5, 10, 15]) {
      vi.setSystemTime(NOW + minutes * MIN)
      await GET(req())
    }
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'failed', attempts: 3, input_tokens: 300, output_tokens: 30, cost_cents: 0.75 })
  })

  it('a swept attempt keeps what was on the row, and the retry adds to it', async () => {
    const stale = runRow({ attempts: 2, started_at: new Date(NOW - 12 * MIN).toISOString(), input_tokens: 900, output_tokens: 120, cost_cents: 0.6 })
    const db = use(scheduleWorld({ runs: [stale] }))
    await GET(req())
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'ok', attempts: 3, input_tokens: 1800, output_tokens: 240, cost_cents: 1.2 })
  })

  it('a run whose code throws after it was claimed keeps the earlier spend', async () => {
    const failed = runRow({ status: 'failed', error_code: 'run_error', input_tokens: 900, output_tokens: 120, cost_cents: 0.6, finished_at: new Date(NOW - MIN).toISOString() })
    const db = use(scheduleWorld({ runs: [failed] }))
    runAgentJob.mockRejectedValueOnce(new Error('kaboom'))
    await GET(req())
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'failed', error_code: 'run_error', attempts: 2, input_tokens: 900, output_tokens: 120, cost_cents: 0.6 })
  })
})

describe('a brief that was not delivered is sent again, and the model is not asked again', () => {
  it('delivery throws, then the next pass only delivers the stored brief', async () => {
    const db = use(scheduleWorld())
    runAgentJob.mockResolvedValueOnce(outcome({ status: 'plain', error_code: 'model_500' }))
    deliverBrief.mockRejectedValueOnce(new Error('recipients unreadable'))
    expect((await (await GET(req())).json()).data).toMatchObject({ started: 1, failed: 1 })
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'failed', error_code: 'delivery_failed', result: DOC, brief_status: 'plain', cost_cents: 0.6 })

    vi.setSystemTime(NOW + 5 * MIN)
    const res = await GET(req())
    expect((await res.json()).data).toMatchObject({ started: 0, retried: 1, failed: 0 })
    expect(runAgentJob).toHaveBeenCalledTimes(1)
    expect(deliverBrief).toHaveBeenCalledTimes(2)
    const sent = deliverBrief.mock.calls[1][1]
    expect(sent.doc).toEqual(DOC)
    expect(sent.run.id).toBe(db.tables.agent_runs[0].id)
    expect(sent.job.id).toBe(JOB)
    expect(db.tables.agent_runs).toHaveLength(1)
    expect(db.tables.agent_runs[0]).toMatchObject({
      status: 'plain', error_code: null, attempts: 2, result: DOC, brief_status: 'plain', model: 'claude-sonnet-5-5',
      input_tokens: 900, output_tokens: 120, cost_cents: 0.6, emailed_count: 2, skipped_recipients: 1, failed_recipients: 0,
    })

    // Delivered: nothing more on a later pass.
    vi.setSystemTime(NOW + 10 * MIN)
    await GET(req())
    expect(deliverBrief).toHaveBeenCalledTimes(2)
  })

  it('a delivery that keeps failing is tried three times in all, with one model run', async () => {
    const db = use(scheduleWorld())
    deliverBrief.mockRejectedValue(new Error('recipients unreadable'))
    for (const minutes of [0, 5, 10, 15, 20]) {
      vi.setSystemTime(NOW + minutes * MIN)
      await GET(req())
    }
    expect(runAgentJob).toHaveBeenCalledTimes(1)
    expect(deliverBrief).toHaveBeenCalledTimes(3)
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'failed', error_code: 'delivery_failed', attempts: 3, result: DOC, brief_status: 'ok', cost_cents: 0.6 })
  })

  it('a delivery-only retry that died is still a delivery-only retry', async () => {
    const stale = runRow({
      attempts: 2, started_at: new Date(NOW - 12 * MIN).toISOString(), result: DOC, brief_status: 'ok', model: 'claude-sonnet-5-5', cost_cents: 0.6,
    })
    const db = use(scheduleWorld({ runs: [stale] }))
    await GET(req())
    expect(runAgentJob).not.toHaveBeenCalled()
    expect(deliverBrief).toHaveBeenCalledTimes(1)
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'ok', attempts: 3, cost_cents: 0.6, emailed_count: 2 })
  })

  it('Agent access switched off in between: nothing is sent and the run is skipped', async () => {
    const failed = runRow({ status: 'failed', error_code: 'delivery_failed', result: DOC, brief_status: 'ok', cost_cents: 0.6, finished_at: new Date(NOW - MIN).toISOString() })
    const db = use(scheduleWorld({ runs: [failed] }))
    agentAccessOn.mockResolvedValue(false)
    await GET(req())
    expect(agentAccessOn).toHaveBeenCalledWith(db, ORG)
    expect(runAgentJob).not.toHaveBeenCalled()
    expect(deliverBrief).not.toHaveBeenCalled()
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'skipped_off', error_code: 'agent_access_off', result: null, brief_status: null, cost_cents: 0.6 })
  })

  it('the Agent access switch cannot be read: the attempt fails and the brief is still kept for the next', async () => {
    const failed = runRow({ status: 'failed', error_code: 'delivery_failed', result: DOC, brief_status: 'plain', cost_cents: 0.6, finished_at: new Date(NOW - MIN).toISOString() })
    const db = use(scheduleWorld({ runs: [failed] }))
    agentAccessOn.mockRejectedValueOnce(new Error('boom'))
    expect((await (await GET(req())).json()).data).toMatchObject({ retried: 1, failed: 1 })
    expect(deliverBrief).not.toHaveBeenCalled()
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'failed', error_code: 'run_error', attempts: 2, result: DOC, brief_status: 'plain', cost_cents: 0.6 })

    vi.setSystemTime(NOW + 5 * MIN)
    await GET(req())
    expect(runAgentJob).not.toHaveBeenCalled()
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'plain', attempts: 3, emailed_count: 2 })
  })

  it('a failed run with no stored brief is run again in full', async () => {
    const failed = runRow({ status: 'failed', error_code: 'gather_failed', finished_at: new Date(NOW - MIN).toISOString() })
    use(scheduleWorld({ runs: [failed] }))
    await GET(req())
    expect(runAgentJob).toHaveBeenCalledTimes(1)
    expect(agentAccessOn).not.toHaveBeenCalled()
  })
})

describe('emails that could not be sent', () => {
  it('every send failed: the run failed (delivery_failed), the brief is kept, and only delivery is retried', async () => {
    const db = use(scheduleWorld())
    deliverBrief.mockResolvedValueOnce({ emailed: 0, skipped: 1, failed: 3, attempted: true })
    expect((await (await GET(req())).json()).data).toMatchObject({ started: 1, failed: 1 })
    expect(db.tables.agent_runs[0]).toMatchObject({
      status: 'failed', error_code: 'delivery_failed', result: DOC, brief_status: 'ok', emailed_count: 0, skipped_recipients: 1, failed_recipients: 3,
    })

    vi.setSystemTime(NOW + 5 * MIN)
    await GET(req())
    expect(runAgentJob).toHaveBeenCalledTimes(1)
    expect(deliverBrief).toHaveBeenCalledTimes(2)
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'ok', attempts: 2, emailed_count: 2, failed_recipients: 0 })
  })

  it('some sends failed: the run stands, the count is stored, and it is not retried', async () => {
    const db = use(scheduleWorld())
    deliverBrief.mockResolvedValueOnce({ emailed: 2, skipped: 0, failed: 1, attempted: true })
    expect((await (await GET(req())).json()).data).toMatchObject({ started: 1, failed: 0 })
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'ok', error_code: null, emailed_count: 2, skipped_recipients: 0, failed_recipients: 1 })

    vi.setSystemTime(NOW + 5 * MIN)
    expect((await (await GET(req())).json()).data).toMatchObject({ started: 0, retried: 0 })
    expect(deliverBrief).toHaveBeenCalledTimes(1)
  })

  it('nobody to email (an empty day, or a list with nobody left) is not a failure', async () => {
    const db = use(scheduleWorld())
    deliverBrief.mockResolvedValueOnce({ emailed: 0, skipped: 2, failed: 0, attempted: true })
    await GET(req())
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'ok', emailed_count: 0, skipped_recipients: 2, failed_recipients: 0 })
  })
})

// MCPAGENT.4 — GET /api/briefs/[id] serves only BRIEF_VISIBLE_STATUSES, and
// the push claims its dedup key when it is sent. So the push waits for the
// stamp, and goes only for a run whose tap will open a brief.
describe('the brief_ready push goes after the run is stamped, for a brief the Briefs page will show', () => {
  it('a delivered brief: one push, after finishRun, with the run, the doc, the job and the studio', async () => {
    const db = use(scheduleWorld())
    const seen = []
    pushBriefReady.mockImplementation(async (dbArg, { run }) => {
      const row = dbArg.tables.agent_runs.find((r) => r.id === run.id)
      seen.push({ status: row.status, finished: Boolean(row.finished_at), result: row.result })
      return { pushed: 2, skipped: 0 }
    })
    await GET(req())

    expect(pushBriefReady).toHaveBeenCalledTimes(1)
    // The row was already stamped, with a status the Briefs page serves.
    expect(seen).toEqual([{ status: 'ok', finished: true, result: DOC }])
    expect(BRIEF_VISIBLE_STATUSES).toContain(seen[0].status)
    expect(deliverBrief.mock.invocationCallOrder[0]).toBeLessThan(pushBriefReady.mock.invocationCallOrder[0])

    const [dbArg, args] = pushBriefReady.mock.calls[0]
    expect(dbArg).toBe(db)
    expect(Object.keys(args).sort()).toEqual(['doc', 'job', 'run', 'studio'])
    expect(args.run.id).toBe(db.tables.agent_runs[0].id)
    expect(args.doc).toBe(DOC)
    expect(args.job).toMatchObject({ id: JOB })
    expect(args.studio).toMatchObject({ id: STUDIO, name: 'Test Studio' })
  })

  it.each(['plain', 'skipped_cap'])('a brief stamped %s is pushed too', async (status) => {
    use(scheduleWorld())
    runAgentJob.mockResolvedValue(outcome({ status }))
    await GET(req())
    expect(pushBriefReady).toHaveBeenCalledTimes(1)
  })

  it('nobody on the list had an address: the delivery step ran, so the push still goes', async () => {
    use(scheduleWorld())
    deliverBrief.mockResolvedValueOnce({ emailed: 0, skipped: 2, failed: 0, attempted: true })
    await GET(req())
    expect(pushBriefReady).toHaveBeenCalledTimes(1)
  })

  it('every email failed: the run is failed and nothing is pushed; the retry that delivers pushes once', async () => {
    const db = use(scheduleWorld())
    deliverBrief.mockResolvedValueOnce({ emailed: 0, skipped: 0, failed: 3, attempted: true })
    await GET(req())
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'failed', error_code: 'delivery_failed' })
    expect(pushBriefReady).not.toHaveBeenCalled()

    vi.setSystemTime(NOW + 5 * MIN)
    await GET(req())
    expect(runAgentJob).toHaveBeenCalledTimes(1)
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'ok', attempts: 2 })
    expect(pushBriefReady).toHaveBeenCalledTimes(1)
    expect(pushBriefReady.mock.calls[0][1].run.id).toBe(db.tables.agent_runs[0].id)
    expect(pushBriefReady.mock.calls[0][1].doc).toEqual(DOC)

    // Delivered and pushed: nothing more on a later pass.
    vi.setSystemTime(NOW + 10 * MIN)
    await GET(req())
    expect(pushBriefReady).toHaveBeenCalledTimes(1)
  })

  it('a delivery that throws: nothing is pushed, on any of its three attempts', async () => {
    const db = use(scheduleWorld())
    deliverBrief.mockRejectedValue(new Error('recipients unreadable'))
    for (const minutes of [0, 5, 10, 15]) {
      vi.setSystemTime(NOW + minutes * MIN)
      await GET(req())
    }
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'failed', error_code: 'delivery_failed', attempts: 3 })
    expect(pushBriefReady).not.toHaveBeenCalled()
  })

  it('a quiet empty day (the delivery step did not run): no push', async () => {
    const db = use(scheduleWorld())
    deliverBrief.mockResolvedValueOnce({ emailed: 0, skipped: 0, failed: 0, attempted: false })
    await GET(req())
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'ok', emailed_count: 0 })
    expect(pushBriefReady).not.toHaveBeenCalled()
  })

  it('a delivery that does not say it ran: no push', async () => {
    use(scheduleWorld())
    deliverBrief.mockResolvedValueOnce({ emailed: 2, skipped: 0, failed: 0 })
    await GET(req())
    expect(pushBriefReady).not.toHaveBeenCalled()
  })

  it('a run with no brief, and a run that failed: no push', async () => {
    use(scheduleWorld({ jobs: [jobRow(JOB, AGENT), jobRow(JOB_2, AGENT)] }))
    runAgentJob
      .mockResolvedValueOnce(outcome({ status: 'skipped_off', error_code: 'agent_access_off', doc: null }))
      .mockRejectedValueOnce(new Error('kaboom'))
    await GET(req())
    expect(pushBriefReady).not.toHaveBeenCalled()
  })

  it('finishRun did not stamp the row: no push', async () => {
    let ran = false
    const db = use(scheduleWorld({ errors: { agent_runs: { update: () => (ran ? { message: 'boom' } : null) } } }))
    runAgentJob.mockImplementationOnce(async () => { ran = true; return outcome() })
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(deliverBrief).toHaveBeenCalledTimes(1)
    expect(db.tables.agent_runs[0].status).toBe('running')
    expect(pushBriefReady).not.toHaveBeenCalled()
  })

  it('a run the sweep already took (no longer running at the stamp): no push', async () => {
    const db = use(scheduleWorld())
    deliverBrief.mockImplementationOnce(async () => {
      db.tables.agent_runs[0].status = 'failed'
      return { emailed: 2, skipped: 0, failed: 0, attempted: true }
    })
    await GET(req())
    expect(pushBriefReady).not.toHaveBeenCalled()
  })

  it('a push that throws is logged and changes nothing: the run stands and the next job runs', async () => {
    const db = use(scheduleWorld({ jobs: [jobRow(JOB, AGENT), jobRow(JOB_2, AGENT)] }))
    pushBriefReady.mockRejectedValueOnce(new Error('push exploded'))
    const res = await GET(req())
    expect((await res.json()).data).toMatchObject({ started: 2, failed: 0 })
    expect(runsOf(db, JOB)[0]).toMatchObject({ status: 'ok', error_code: null, emailed_count: 2 })
    expect(runsOf(db, JOB_2)[0]).toMatchObject({ status: 'ok' })
    expect(pushBriefReady).toHaveBeenCalledTimes(2)
    expect(logError.mock.calls.some(([, message]) => /push/.test(message))).toBe(true)
  })
})

describe('run now on something that is off, or asked long ago', () => {
  it('a request older than 60 minutes is cleared at the start of the pass and never runs', async () => {
    const db = use(scheduleWorld({
      jobs: [jobRow(JOB, AGENT, { days: [6], run_requested_at: new Date(NOW - 61 * MIN).toISOString(), run_requested_by: ADMIN })],
    }))
    const res = await GET(req())
    expect((await res.json()).data).toMatchObject({ manual: 0, expired_requests: 1 })
    expect(runAgentJob).not.toHaveBeenCalled()
    expect(db.tables.agent_runs).toEqual([])
    expect(db.tables.agent_jobs[0]).toMatchObject({ run_requested_at: null, run_requested_by: null })
  })

  it('an old request on a switched-off job is cleared too, so switching it on days later runs nothing', async () => {
    const db = use(scheduleWorld({
      jobs: [jobRow(JOB, AGENT, { enabled: false, days: [6], run_requested_at: '2026-11-27T09:00:00.000Z', run_requested_by: ADMIN })],
    }))
    expect((await (await GET(req())).json()).data).toMatchObject({ manual: 0, expired_requests: 1 })
    db.tables.agent_jobs[0].enabled = true
    vi.setSystemTime(NOW + 5 * MIN)
    expect((await (await GET(req())).json()).data).toMatchObject({ manual: 0, expired_requests: 0 })
    expect(runAgentJob).not.toHaveBeenCalled()
  })

  it('a request 59 minutes old still runs', async () => {
    use(scheduleWorld({
      jobs: [jobRow(JOB, AGENT, { days: [6], run_requested_at: new Date(NOW - 59 * MIN).toISOString(), run_requested_by: ADMIN })],
    }))
    expect((await (await GET(req())).json()).data).toMatchObject({ manual: 1, expired_requests: 0 })
  })
})

describe('the job is read again immediately before its run', () => {
  /** While the first job runs, somebody changes the second. */
  const whileFirstRuns = (db, change) => runAgentJob.mockImplementationOnce(async () => {
    change(db.tables.agent_jobs.find((j) => j.id === JOB_2))
    return outcome()
  })

  it('a job switched off after the pass read its work is skipped, with no run row', async () => {
    const db = use(scheduleWorld({ jobs: [jobRow(JOB, AGENT), jobRow(JOB_2, AGENT)] }))
    whileFirstRuns(db, (job) => { job.enabled = false })
    const res = await GET(req())
    expect((await res.json()).data).toMatchObject({ started: 1, skipped_off: 1, failed: 0 })
    expect(runAgentJob).toHaveBeenCalledTimes(1)
    expect(runsOf(db, JOB_2)).toEqual([])
  })

  it('a job removed after the pass read its work is skipped, with no run row', async () => {
    const db = use(scheduleWorld({ jobs: [jobRow(JOB, AGENT), jobRow(JOB_2, AGENT)] }))
    whileFirstRuns(db, (job) => { job.enabled = false; job.removed_at = new Date(NOW).toISOString() })
    expect((await (await GET(req())).json()).data).toMatchObject({ started: 1, skipped_off: 1 })
    expect(runsOf(db, JOB_2)).toEqual([])
  })

  it('a failed run is not retried once its job is off', async () => {
    const failed = runRow({ status: 'failed', error_code: 'run_error', finished_at: new Date(NOW - MIN).toISOString() })
    const db = use(scheduleWorld({ jobs: [jobRow(JOB_2, AGENT, { days: [6], run_requested_at: new Date(NOW - MIN).toISOString(), run_requested_by: ADMIN }), jobRow(JOB, AGENT)], runs: [failed] }))
    // The manual run of JOB_2 goes first; meanwhile JOB is switched off.
    runAgentJob.mockImplementationOnce(async () => {
      db.tables.agent_jobs.find((j) => j.id === JOB).enabled = false
      return outcome()
    })
    expect((await (await GET(req())).json()).data).toMatchObject({ manual: 1, retried: 0, skipped_off: 1 })
    expect(db.tables.agent_runs.find((r) => r.id === failed.id)).toMatchObject({ status: 'failed', attempts: 1 })
  })

  it('a run-now request withdrawn (the job was switched off) after the pass read it does not run', async () => {
    const db = use(scheduleWorld({
      jobs: [
        jobRow(JOB, AGENT, { days: [6], run_requested_at: new Date(NOW - 2 * MIN).toISOString(), run_requested_by: ADMIN }),
        jobRow(JOB_2, AGENT, { days: [6], run_requested_at: new Date(NOW - MIN).toISOString(), run_requested_by: ADMIN }),
      ],
    }))
    whileFirstRuns(db, (job) => { job.enabled = false; job.run_requested_at = null; job.run_requested_by = null })
    expect((await (await GET(req())).json()).data).toMatchObject({ manual: 1, skipped_off: 1 })
    expect(runsOf(db, JOB_2)).toEqual([])
  })

  it('a job that cannot be read again is counted as failed and not run', async () => {
    let reads = 0
    const db = use(scheduleWorld({ errors: { agent_jobs: { select: () => ((reads += 1) > 1 ? { message: 'boom' } : null) } } }))
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect((await res.json()).data).toMatchObject({ started: 0, failed: 1 })
    expect(runAgentJob).not.toHaveBeenCalled()
    expect(db.tables.agent_runs).toEqual([])
  })
})

describe('midnight, and a job newer than its time', () => {
  it('a 23:57 job is started by the 00:00 pass for yesterday, and a run-now beside it is dated today', async () => {
    vi.setSystemTime(Date.parse('2026-12-02T00:00:10Z'))
    const db = use(scheduleWorld({
      jobs: [jobRow(JOB, AGENT, { local_time: '23:57:00', run_requested_at: '2026-12-01T23:59:00.000Z', run_requested_by: ADMIN })],
    }))
    expect((await (await GET(req())).json()).data).toMatchObject({ started: 1, manual: 1, missed: 0 })
    expect(db.tables.agent_runs.map((r) => [r.trigger, r.local_date]).sort()).toEqual([['manual', '2026-12-02'], ['schedule', '2026-12-01']])

    // The next passes do not start it again, for either date.
    vi.setSystemTime(Date.parse('2026-12-02T00:05:10Z'))
    expect((await (await GET(req())).json()).data).toMatchObject({ started: 0, manual: 0 })
    expect(db.tables.agent_runs).toHaveLength(2)
  })

  it('a 22:00 run that failed is retried at 00:30', async () => {
    vi.setSystemTime(Date.parse('2026-12-02T00:30:10Z'))
    const failed = runRow({ status: 'failed', error_code: 'run_error', local_date: '2026-12-01', started_at: '2026-12-01T22:00:10.000Z', finished_at: '2026-12-01T22:01:00.000Z' })
    const db = use(scheduleWorld({ jobs: [jobRow(JOB, AGENT, { local_time: '22:00:00' })], runs: [failed] }))
    expect((await (await GET(req())).json()).data).toMatchObject({ started: 0, retried: 1 })
    expect(db.tables.agent_runs).toHaveLength(1)
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'ok', attempts: 2, local_date: '2026-12-01' })
    expect(runAgentJob.mock.calls[0][1].run.local_date).toBe('2026-12-01')
  })

  it('a job made at 14:00 for 07:00 records no miss today and runs tomorrow', async () => {
    vi.setSystemTime(Date.parse('2026-12-01T14:05:00Z'))
    const db = use(scheduleWorld({ jobs: [jobRow(JOB, AGENT, { schedule_from: '2026-12-01T14:00:00.000Z' })] }))
    expect((await (await GET(req())).json()).data).toMatchObject({ started: 0, missed: 0 })
    expect(db.tables.agent_runs).toEqual([])

    vi.setSystemTime(Date.parse('2026-12-02T07:00:10Z'))
    expect((await (await GET(req())).json()).data).toMatchObject({ started: 1, missed: 0 })
    expect(db.tables.agent_runs[0]).toMatchObject({ local_date: '2026-12-02', status: 'ok' })
  })
})
