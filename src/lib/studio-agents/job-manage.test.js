// MCPAGENT.2 — an agent's jobs: list, create, edit, remove, run now, history
// (spec 2.1, 2.4 "Run now", 2.6).
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

import { loadJobAgent, listJobs, createJob, updateJob, removeJob, requestRun, runHistory } from './job-manage'
import { AGENT_JOB_LIMIT_MESSAGE } from './job-manage'
import {
  jobWorld, jobRow, agentRow, ORG, OTHER_ORG, STUDIO, AGENT, SIBLING_AGENT, FOREIGN_AGENT, JOB, SIBLING_JOB, FOREIGN_JOB,
  ADMIN, ANN, OLIVE, RORY, OLGA, pid,
} from './job-tables.test-helpers.js'

const agent = agentRow(AGENT, ORG, STUDIO)
const studio = { id: STUDIO, organization_id: ORG, name: 'Test Studio', features: {} }
const input = (over = {}) => ({ kind: 'todays_classes', local_time: '07:30', days: [1, 3, 5], recipient_ids: [ANN, OLIVE], ...over })
const run = (n, over = {}) => ({
  id: `20000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`, job_id: JOB, agent_id: AGENT, organization_id: ORG,
  location_id: STUDIO, local_date: '2026-11-10', trigger: 'schedule', requested_by: null, status: 'ok', attempts: 1,
  error_code: null, model: 'm', input_tokens: 10, output_tokens: 5, cost_cents: 1.5, result: { title: 'SECRET BRIEF', items: [{ title: 'A member name' }] },
  emailed_count: 2, skipped_recipients: 0, started_at: `2026-11-${String(n).padStart(2, '0')}T07:00:00Z`, finished_at: `2026-11-${String(n).padStart(2, '0')}T07:00:20Z`, ...over,
})

beforeEach(() => vi.clearAllMocks())

describe('loadJobAgent', () => {
  it('answers the live agent and its studio inside the organisations the caller administers', async () => {
    const out = await loadJobAgent(jobWorld(), { agentId: AGENT, adminOrgIds: [ORG] })
    expect(out.agent).toMatchObject({ id: AGENT, location_id: STUDIO })
    expect(out.studio).toMatchObject({ id: STUDIO, features: {} })
  })

  it('finds nothing for another organisation\'s agent, an unknown id, a malformed id or a removed agent', async () => {
    const db = jobWorld()
    expect(await loadJobAgent(db, { agentId: FOREIGN_AGENT, adminOrgIds: [ORG] })).toBeNull()
    expect(await loadJobAgent(db, { agentId: pid(99), adminOrgIds: [ORG] })).toBeNull()
    expect(await loadJobAgent(db, { agentId: 'nope', adminOrgIds: [ORG] })).toBeNull()
    expect(await loadJobAgent(db, { agentId: AGENT, adminOrgIds: [] })).toBeNull()
    db.tables.studio_agents[0].removed_at = '2026-11-20T10:00:00Z'
    expect(await loadJobAgent(db, { agentId: AGENT, adminOrgIds: [ORG] })).toBeNull()
  })

  it('a master (null) reaches any organisation', async () => {
    expect((await loadJobAgent(jobWorld(), { agentId: FOREIGN_AGENT, adminOrgIds: null })).agent.organization_id).toBe(OTHER_ORG)
  })
})

describe('listJobs', () => {
  it('lists this agent\'s live jobs as views: HH:MM, the kind\'s label, who is on the list', async () => {
    const out = await listJobs(jobWorld(), agent, { studio })
    expect(out).toEqual([{
      id: JOB, kind: 'todays_classes', kind_label: "Today's classes (test)", local_time: '07:00', days: [1, 2, 3, 4, 5],
      send_when_empty: false, enabled: true, run_requested_at: null,
      recipients: [{ id: ANN, full_name: 'Ann', qualifies: true }], last_run: null,
    }])
  })

  it('never lists a removed job or another agent\'s job', async () => {
    const db = jobWorld({ jobs: [jobRow(JOB, AGENT, { removed_at: '2026-11-20T10:00:00Z' }), jobRow(SIBLING_JOB, SIBLING_AGENT), jobRow(FOREIGN_JOB, FOREIGN_AGENT)] })
    expect(await listJobs(db, agent, { studio })).toEqual([])
  })

  it('says when a person on the list no longer qualifies, and still names them', async () => {
    const db = jobWorld({ recipients: [{ job_id: JOB, profile_id: ANN }, { job_id: JOB, profile_id: OLGA }, { job_id: JOB, profile_id: RORY }] })
    const [job] = await listJobs(db, agent, { studio })
    expect(job.recipients).toEqual([
      { id: ANN, full_name: 'Ann', qualifies: true },
      { id: OLGA, full_name: 'Olga', qualifies: false },
      { id: RORY, full_name: 'Rory', qualifies: false },
    ])
  })

  it('carries the newest run as last_run, without the stored brief', async () => {
    const db = jobWorld({ runs: [run(8), run(9, { status: 'plain', cost_cents: 0, emailed_count: 1 }), run(10, { job_id: SIBLING_JOB, agent_id: SIBLING_AGENT })] })
    const [job] = await listJobs(db, agent, { studio })
    expect(job.last_run).toEqual({ status: 'plain', started_at: '2026-11-09T07:00:00Z', cost_cents: 0, emailed_count: 1 })
  })

  it('reads the studio itself when none is passed', async () => {
    const [job] = await listJobs(jobWorld(), agent)
    expect(job.recipients).toEqual([{ id: ANN, full_name: 'Ann', qualifies: true }])
  })

  it('throws when a read fails', async () => {
    await expect(listJobs(jobWorld({ jobErrors: { agent_jobs: { select: { message: 'boom' } } } }), agent, { studio })).rejects.toThrow(/boom/)
  })
})

describe('createJob', () => {
  it('writes the job for this agent and its list, and answers the view', async () => {
    const db = jobWorld({ jobs: [], recipients: [] })
    const out = await createJob(db, { agent, studio, input: input({ send_when_empty: true }), actorId: ADMIN })
    expect(out.ok).toBe(true)
    expect(db.jobTables.agent_jobs).toHaveLength(1)
    expect(db.jobTables.agent_jobs[0]).toMatchObject({
      agent_id: AGENT, kind: 'todays_classes', local_time: '07:30', days: [1, 3, 5], send_when_empty: true, enabled: true, created_by: ADMIN, updated_by: ADMIN,
    })
    expect(db.jobTables.agent_job_recipients.map((r) => [r.job_id, r.profile_id, r.added_by])).toEqual([
      [out.job.id, ANN, ADMIN], [out.job.id, OLIVE, ADMIN],
    ])
    expect(out.job).toMatchObject({ local_time: '07:30', days: [1, 3, 5], send_when_empty: true, recipients: [{ id: ANN, full_name: 'Ann', qualifies: true }, { id: OLIVE, full_name: 'Olive', qualifies: true }], last_run: null })
  })

  it('sorts the days and drops a repeated recipient', async () => {
    const db = jobWorld({ jobs: [], recipients: [] })
    await createJob(db, { agent, studio, input: input({ days: [5, 1, 3], recipient_ids: [ANN, ANN] }), actorId: ADMIN })
    expect(db.jobTables.agent_jobs[0].days).toEqual([1, 3, 5])
    expect(db.jobTables.agent_job_recipients).toHaveLength(1)
  })

  it('a job may have nobody on its list', async () => {
    const db = jobWorld({ jobs: [], recipients: [] })
    const out = await createJob(db, { agent, studio, input: input({ recipient_ids: [] }), actorId: ADMIN })
    expect(out.ok).toBe(true)
    expect(out.job.recipients).toEqual([])
  })

  it.each([
    ['works at another studio', RORY],
    ['has Contacts switched off at the studio', OLGA],
    ['does not exist', pid(77)],
  ])('refuses a recipient who %s, and writes nothing', async (_label, id) => {
    const db = jobWorld({ jobs: [], recipients: [] })
    const out = await createJob(db, { agent, studio, input: input({ recipient_ids: [ANN, id] }), actorId: ADMIN })
    expect(out).toMatchObject({ ok: false, code: 'invalid_recipient' })
    expect(db.jobTables.agent_jobs).toEqual([])
    expect(db.jobTables.agent_job_recipients).toEqual([])
  })

  it('refuses the sixth live job; a removed one does not count', async () => {
    const five = [1, 2, 3, 4, 5].map((n) => jobRow(`10000000-0000-4000-8000-00000000010${n}`, AGENT))
    const db = jobWorld({ jobs: [...five, jobRow(JOB, AGENT, { removed_at: '2026-11-20T10:00:00Z' })], recipients: [] })
    expect(await createJob(db, { agent, studio, input: input(), actorId: ADMIN })).toEqual({ ok: false, code: 'limit_reached' })
    expect(db.jobTables.agent_jobs).toHaveLength(6)

    db.jobTables.agent_jobs[0].removed_at = '2026-11-21T10:00:00Z'
    expect((await createJob(db, { agent, studio, input: input(), actorId: ADMIN })).ok).toBe(true)
  })

  it('reads the database\'s own refusal at the limit (a race) as limit_reached', async () => {
    const db = jobWorld({ jobs: [], recipients: [], jobErrors: { agent_jobs: { insert: { code: '23514', message: AGENT_JOB_LIMIT_MESSAGE } } } })
    expect(await createJob(db, { agent, studio, input: input(), actorId: ADMIN })).toEqual({ ok: false, code: 'limit_reached' })
  })

  it('a list that cannot be written leaves no live job behind', async () => {
    const db = jobWorld({ jobs: [], recipients: [], jobErrors: { agent_job_recipients: { insert: { message: 'boom' } } } })
    expect(await createJob(db, { agent, studio, input: input(), actorId: ADMIN })).toEqual({ ok: false, code: 'failed' })
    expect(db.jobTables.agent_jobs.filter((j) => j.removed_at === null)).toEqual([])
  })

  it('failed when the candidates cannot be read, and nothing is written', async () => {
    const db = jobWorld({ jobs: [], recipients: [], errors: { profile_locations: { select: { message: 'boom' } } } })
    expect(await createJob(db, { agent, studio, input: input(), actorId: ADMIN })).toEqual({ ok: false, code: 'failed' })
    expect(db.jobTables.agent_jobs).toEqual([])
  })
})

describe('updateJob', () => {
  it('saves the fields given and leaves the rest', async () => {
    const db = jobWorld()
    const out = await updateJob(db, { agent, studio, jobId: JOB, patch: { local_time: '06:15', enabled: false, days: [7, 6] }, actorId: ADMIN })
    expect(out.ok).toBe(true)
    expect(db.jobTables.agent_jobs[0]).toMatchObject({ local_time: '06:15', enabled: false, days: [6, 7], send_when_empty: false, updated_by: ADMIN, agent_id: AGENT })
    expect(out.job).toMatchObject({ id: JOB, local_time: '06:15', enabled: false, days: [6, 7], recipients: [{ id: ANN, full_name: 'Ann', qualifies: true }] })
  })

  it('replaces the list as a set', async () => {
    const db = jobWorld({ recipients: [{ job_id: JOB, profile_id: ANN, added_by: pid(50) }, { job_id: SIBLING_JOB, profile_id: ANN }] })
    const out = await updateJob(db, { agent, studio, jobId: JOB, patch: { recipient_ids: [OLIVE] }, actorId: ADMIN })
    expect(out.ok).toBe(true)
    expect(db.jobTables.agent_job_recipients.filter((r) => r.job_id === JOB).map((r) => [r.profile_id, r.added_by])).toEqual([[OLIVE, ADMIN]])
    // Another job's list is not touched.
    expect(db.jobTables.agent_job_recipients.filter((r) => r.job_id === SIBLING_JOB)).toHaveLength(1)
    expect(out.job.recipients).toEqual([{ id: OLIVE, full_name: 'Olive', qualifies: true }])
  })

  it('keeps a row that stays, so who added it is not rewritten', async () => {
    const db = jobWorld({ recipients: [{ job_id: JOB, profile_id: ANN, added_by: pid(50) }] })
    await updateJob(db, { agent, studio, jobId: JOB, patch: { recipient_ids: [ANN, OLIVE] }, actorId: ADMIN })
    expect(db.jobTables.agent_job_recipients.map((r) => [r.profile_id, r.added_by])).toEqual([[ANN, pid(50)], [OLIVE, ADMIN]])
  })

  it('refuses a NEWLY added person who is not a candidate, and changes nothing', async () => {
    const db = jobWorld()
    const out = await updateJob(db, { agent, studio, jobId: JOB, patch: { enabled: false, recipient_ids: [ANN, RORY] }, actorId: ADMIN })
    expect(out).toMatchObject({ ok: false, code: 'invalid_recipient' })
    expect(db.jobTables.agent_jobs[0].enabled).toBe(true)
    expect(db.jobTables.agent_job_recipients.map((r) => r.profile_id)).toEqual([ANN])
  })

  it('a person already on the list who no longer qualifies may stay', async () => {
    const db = jobWorld({ recipients: [{ job_id: JOB, profile_id: OLGA }] })
    const out = await updateJob(db, { agent, studio, jobId: JOB, patch: { recipient_ids: [OLGA, ANN] }, actorId: ADMIN })
    expect(out.ok).toBe(true)
    expect(out.job.recipients).toEqual([{ id: ANN, full_name: 'Ann', qualifies: true }, { id: OLGA, full_name: 'Olga', qualifies: false }])
  })

  it('an empty patch answers the job unchanged and writes nothing', async () => {
    const db = jobWorld()
    const out = await updateJob(db, { agent, studio, jobId: JOB, patch: {}, actorId: ADMIN })
    expect(out.ok).toBe(true)
    expect(db.jobCalls.filter((c) => c.op !== 'select')).toEqual([])
  })

  it('never moves a job to another agent, whatever the patch says', async () => {
    const db = jobWorld()
    await updateJob(db, { agent, studio, jobId: JOB, patch: { agent_id: SIBLING_AGENT, enabled: false }, actorId: ADMIN })
    expect(db.jobTables.agent_jobs[0]).toMatchObject({ agent_id: AGENT, enabled: false })
  })

  it.each([['another agent\'s job', SIBLING_JOB], ['another organisation\'s job', FOREIGN_JOB], ['an unknown id', pid(88)], ['a malformed id', 'nope']])('not_found for %s, and nothing changes', async (_label, jobId) => {
    const db = jobWorld()
    expect(await updateJob(db, { agent, studio, jobId, patch: { enabled: false }, actorId: ADMIN })).toEqual({ ok: false, code: 'not_found' })
    expect(db.jobTables.agent_jobs.every((j) => j.enabled === true)).toBe(true)
  })

  it('not_found for a removed job', async () => {
    const db = jobWorld({ jobs: [jobRow(JOB, AGENT, { removed_at: '2026-11-20T10:00:00Z' })] })
    expect(await updateJob(db, { agent, studio, jobId: JOB, patch: { enabled: false }, actorId: ADMIN })).toEqual({ ok: false, code: 'not_found' })
  })

  it('failed when the write fails', async () => {
    const db = jobWorld({ jobErrors: { agent_jobs: { update: { message: 'boom' } } } })
    expect(await updateJob(db, { agent, studio, jobId: JOB, patch: { enabled: false }, actorId: ADMIN })).toEqual({ ok: false, code: 'failed' })
  })
})

describe('removeJob', () => {
  it('marks the job removed and deletes nothing: its runs and its list stay', async () => {
    const db = jobWorld({ runs: [run(8)], calls: [{ id: pid(60), run_id: run(8).id, tool: 'get_classes', ok: true, error_code: null, duration_ms: 12 }] })
    expect(await removeJob(db, { agent, jobId: JOB, actorId: ADMIN })).toEqual({ ok: true })
    expect(db.jobTables.agent_jobs).toHaveLength(3)
    expect(db.jobTables.agent_jobs[0]).toMatchObject({ removed_by: ADMIN, updated_by: ADMIN, enabled: false })
    expect(db.jobTables.agent_jobs[0].removed_at).toBeTruthy()
    expect(db.jobTables.agent_runs).toHaveLength(1)
    expect(db.jobTables.agent_tool_calls).toHaveLength(1)
    expect(db.jobTables.agent_job_recipients).toHaveLength(1)
    expect(db.jobCalls.filter((c) => c.op === 'delete')).toEqual([])
  })

  it('not_found for another agent\'s job or one already removed', async () => {
    const db = jobWorld()
    expect(await removeJob(db, { agent, jobId: SIBLING_JOB, actorId: ADMIN })).toEqual({ ok: false, code: 'not_found' })
    expect(db.jobTables.agent_jobs[1].removed_at).toBeNull()
    await removeJob(db, { agent, jobId: JOB, actorId: ADMIN })
    expect(await removeJob(db, { agent, jobId: JOB, actorId: ADMIN })).toEqual({ ok: false, code: 'not_found' })
  })
})

describe('requestRun', () => {
  it('stamps the request and who asked, and answers when it was queued', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T09:00:00Z'))
    try {
      const db = jobWorld()
      expect(await requestRun(db, { agent, jobId: JOB, actorId: ADMIN })).toEqual({ ok: true, queued_at: '2026-12-01T09:00:00.000Z' })
      expect(db.jobTables.agent_jobs[0]).toMatchObject({ run_requested_at: '2026-12-01T09:00:00.000Z', run_requested_by: ADMIN })
      expect(db.jobTables.agent_runs).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses a switched-off job', async () => {
    const db = jobWorld({ jobs: [jobRow(JOB, AGENT, { enabled: false })] })
    expect(await requestRun(db, { agent, jobId: JOB, actorId: ADMIN })).toEqual({ ok: false, code: 'job_off' })
    expect(db.jobTables.agent_jobs[0].run_requested_at).toBeNull()
  })

  it('refuses while the agent is switched off', async () => {
    const db = jobWorld()
    expect(await requestRun(db, { agent: { ...agent, enabled: false }, jobId: JOB, actorId: ADMIN })).toEqual({ ok: false, code: 'agent_off' })
    expect(db.jobTables.agent_jobs[0].run_requested_at).toBeNull()
  })

  it('not_found for another agent\'s job', async () => {
    const db = jobWorld()
    expect(await requestRun(db, { agent, jobId: SIBLING_JOB, actorId: ADMIN })).toEqual({ ok: false, code: 'not_found' })
    expect(db.jobTables.agent_jobs[1].run_requested_at).toBeNull()
  })
})

describe('a run-now request does not outlive the job being on', () => {
  const requested = (over = {}) => jobRow(JOB, AGENT, { run_requested_at: '2026-12-01T09:00:00.000Z', run_requested_by: ADMIN, ...over })

  it('switching a job off clears its request', async () => {
    const db = jobWorld({ jobs: [requested()] })
    expect((await updateJob(db, { agent, studio, jobId: JOB, actorId: ADMIN, patch: { enabled: false } })).ok).toBe(true)
    expect(db.jobTables.agent_jobs[0]).toMatchObject({ enabled: false, run_requested_at: null, run_requested_by: null })
  })

  it('any other edit leaves the request alone', async () => {
    const db = jobWorld({ jobs: [requested()] })
    await updateJob(db, { agent, studio, jobId: JOB, actorId: ADMIN, patch: { send_when_empty: true, enabled: true } })
    expect(db.jobTables.agent_jobs[0]).toMatchObject({ run_requested_at: '2026-12-01T09:00:00.000Z', run_requested_by: ADMIN })
  })

  it('removing a job clears its request', async () => {
    const db = jobWorld({ jobs: [requested()] })
    expect(await removeJob(db, { agent, jobId: JOB, actorId: ADMIN })).toEqual({ ok: true })
    expect(db.jobTables.agent_jobs[0]).toMatchObject({ enabled: false, run_requested_at: null, run_requested_by: null })
    expect(db.jobTables.agent_jobs[0].removed_at).toBeTruthy()
  })
})

describe('schedule_from: where a job\'s schedule counts from', () => {
  const OLD = '2026-11-02T10:00:00.000Z'
  const NOW = '2026-12-01T09:00:00.000Z'
  const edit = async (job, patch) => {
    const db = jobWorld({ jobs: [jobRow(JOB, AGENT, { schedule_from: OLD, ...job })] })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
    try {
      expect((await updateJob(db, { agent, studio, jobId: JOB, actorId: ADMIN, patch })).ok).toBe(true)
    } finally {
      vi.useRealTimers()
    }
    return db.jobTables.agent_jobs[0].schedule_from
  }

  it('a new job counts from now', async () => {
    const db = jobWorld({ jobs: [] })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
    try {
      expect((await createJob(db, { agent, studio, actorId: ADMIN, input: input() })).ok).toBe(true)
    } finally {
      vi.useRealTimers()
    }
    expect(db.jobTables.agent_jobs[0].schedule_from).toBe(NOW)
    // Written by the code, not left to the column's default.
    expect(db.jobCalls.find((c) => c.table === 'agent_jobs' && c.op === 'insert').payload.schedule_from).toBe(NOW)
  })

  it('switching a job back on counts from now', async () => {
    expect(await edit({ enabled: false }, { enabled: true })).toBe(NOW)
  })

  it('a new time or new days count from now', async () => {
    expect(await edit({}, { local_time: '16:00' })).toBe(NOW)
    expect(await edit({}, { days: [6, 7] })).toBe(NOW)
  })

  it('the same time, the same days, on while already on, off, or another field: unchanged', async () => {
    expect(await edit({}, { local_time: '07:00', days: [5, 4, 3, 2, 1], enabled: true })).toBe(OLD)
    expect(await edit({}, { enabled: false })).toBe(OLD)
    expect(await edit({}, { send_when_empty: true, recipient_ids: [ANN, OLIVE] })).toBe(OLD)
    expect(await edit({ enabled: false }, { send_when_empty: true })).toBe(OLD)
  })
})

describe('runHistory', () => {
  it('answers the last 30 runs, newest first, each with its tool calls, and never the stored brief', async () => {
    const runs = Array.from({ length: 28 }, (_, i) => run(i + 1)).concat([
      run(29, { trigger: 'manual', status: 'failed', error_code: 'timed_out', emailed_count: null, skipped_recipients: null }),
      run(30), run(31, { started_at: '2026-12-01T07:00:00Z' }), run(32, { started_at: '2026-12-02T07:00:00Z', failed_recipients: 1 }),
      run(40, { job_id: SIBLING_JOB, agent_id: SIBLING_AGENT, started_at: '2026-12-03T07:00:00Z' }),
    ])
    const calls = [
      { id: pid(61), run_id: run(32).id, tool: 'get_classes', ok: true, error_code: null, duration_ms: 40, created_at: '2026-12-02T07:00:01Z' },
      { id: pid(62), run_id: run(32).id, tool: 'get_class_roster', ok: false, error_code: 'not_allowed', duration_ms: 3, created_at: '2026-12-02T07:00:02Z' },
      { id: pid(63), run_id: run(40).id, tool: 'get_classes', ok: true, error_code: null, duration_ms: 9, created_at: '2026-12-03T07:00:01Z' },
    ]
    const out = await runHistory(jobWorld({ runs, calls }), { agent, jobId: JOB })
    expect(out.ok).toBe(true)
    expect(out.runs).toHaveLength(30)
    expect(out.runs[0]).toEqual({
      id: run(32).id, trigger: 'schedule', status: 'ok', error_code: null, started_at: '2026-12-02T07:00:00Z', finished_at: run(32).finished_at,
      cost_cents: 1.5, emailed_count: 2, skipped_recipients: 0, failed_recipients: 1, has_brief: false,
      calls: [
        { tool: 'get_classes', ok: true, error_code: null, duration_ms: 40 },
        { tool: 'get_class_roster', ok: false, error_code: 'not_allowed', duration_ms: 3 },
      ],
    })
    expect(out.runs[1].started_at).toBe('2026-12-01T07:00:00Z')
    expect(out.runs[1].failed_recipients).toBeNull()
    expect(out.runs.every((r) => r.id !== run(40).id)).toBe(true)
    expect(out.runs.find((r) => r.id === run(29).id)).toMatchObject({ trigger: 'manual', status: 'failed', error_code: 'timed_out', calls: [] })
    // The two oldest fall off the end.
    expect(out.runs.map((r) => r.id)).not.toContain(run(1).id)
    expect(JSON.stringify(out)).not.toMatch(/SECRET BRIEF|A member name|result/)
  })

  it('never asks the database for the stored brief', async () => {
    const db = jobWorld({ runs: [run(8)] })
    await runHistory(db, { agent, jobId: JOB })
    const asked = db.jobCalls.filter((c) => c.table === 'agent_runs').map((c) => c.columns)
    expect(asked.length).toBeGreaterThan(0)
    for (const columns of asked) expect(columns.split(',').map((c) => c.trim())).not.toContain('result')
  })

  it('not_found for another agent\'s job', async () => {
    expect(await runHistory(jobWorld({ runs: [run(8, { job_id: SIBLING_JOB, agent_id: SIBLING_AGENT })] }), { agent, jobId: SIBLING_JOB })).toEqual({ ok: false, code: 'not_found' })
  })

  it('failed when the runs cannot be read', async () => {
    expect(await runHistory(jobWorld({ jobErrors: { agent_runs: { select: { message: 'boom' } } } }), { agent, jobId: JOB })).toEqual({ ok: false, code: 'failed' })
  })
})
