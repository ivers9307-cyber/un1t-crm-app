// MCPAGENT.2 — edit or remove one job of one agent.

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/auth', async () => {
  const actual = await vi.importActual('@/lib/auth')
  return { ...actual, getCurrentUser: vi.fn() }
})
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
import { PATCH, DELETE } from './route.js'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import {
  jobWorld, ORG_ADMIN_USER, STUDIO_OWNER_USER, AGENT, SIBLING_AGENT, FOREIGN_AGENT, JOB, SIBLING_JOB, FOREIGN_JOB, ADMIN, ANN, OLIVE, RORY, pid,
} from '@/lib/studio-agents/job-tables.test-helpers.js'

const req = (method, body) => new Request(`http://localhost/api/settings/org-agents/${AGENT}/jobs/${JOB}`, {
  method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})
const at = (id, jobId) => ({ params: Promise.resolve({ id, jobId }) })

let db
const use = (world) => { db = world; createServerClient.mockReturnValue(db); return db }

beforeEach(() => {
  vi.clearAllMocks()
  use(jobWorld())
  getCurrentUser.mockResolvedValue(ORG_ADMIN_USER)
})

describe('who may edit or remove a job', () => {
  it('401 with no session; 403 for a studio owner who is not an organisation admin', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await PATCH(req('PATCH', { enabled: false }), at(AGENT, JOB))).status).toBe(401)
    expect((await DELETE(req('DELETE'), at(AGENT, JOB))).status).toBe(401)
    getCurrentUser.mockResolvedValue(STUDIO_OWNER_USER)
    expect((await PATCH(req('PATCH', { enabled: false }), at(AGENT, JOB))).status).toBe(403)
    expect((await DELETE(req('DELETE'), at(AGENT, JOB))).status).toBe(403)
    expect(db.jobTables.agent_jobs[0]).toMatchObject({ enabled: true, removed_at: null })
  })

  it('an agent of another organisation is 404, even with its own job id', async () => {
    for (const res of [await PATCH(req('PATCH', { enabled: false }), at(FOREIGN_AGENT, FOREIGN_JOB)), await DELETE(req('DELETE'), at(FOREIGN_AGENT, FOREIGN_JOB))]) {
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ success: false, error: 'Agent not found' })
    }
    expect(db.jobTables.agent_jobs[2]).toMatchObject({ enabled: true, removed_at: null })
  })

  it('a job of another agent, an unknown job and a malformed job id are 404, and nothing changes', async () => {
    for (const jobId of [SIBLING_JOB, FOREIGN_JOB, pid(88), 'not-an-id']) {
      for (const res of [await PATCH(req('PATCH', { enabled: false }), at(AGENT, jobId)), await DELETE(req('DELETE'), at(AGENT, jobId))]) {
        expect(res.status).toBe(404)
        expect(await res.json()).toEqual({ success: false, error: 'Job not found' })
      }
    }
    expect(db.jobTables.agent_jobs.every((j) => j.enabled === true && j.removed_at === null)).toBe(true)
  })
})

describe('PATCH /api/settings/org-agents/[id]/jobs/[jobId]', () => {
  it('saves the time, the days and the switches', async () => {
    const res = await PATCH(req('PATCH', { local_time: '18:05', days: [6, 7], enabled: false, send_when_empty: true }), at(AGENT, JOB))
    expect(res.status).toBe(200)
    expect((await res.json()).data.job).toMatchObject({ id: JOB, local_time: '18:05', days: [6, 7], enabled: false, send_when_empty: true })
    expect(db.jobTables.agent_jobs[0].updated_by).toBe(ADMIN)
  })

  it('replaces the list as a set', async () => {
    const res = await PATCH(req('PATCH', { recipient_ids: [OLIVE] }), at(AGENT, JOB))
    expect(res.status).toBe(200)
    expect((await res.json()).data.job.recipients).toEqual([{ id: OLIVE, full_name: 'Olive', qualifies: true }])
    expect(db.jobTables.agent_job_recipients.map((r) => r.profile_id)).toEqual([OLIVE])
  })

  it('never moves a job to another agent', async () => {
    await PATCH(req('PATCH', { agent_id: SIBLING_AGENT, enabled: false }), at(AGENT, JOB))
    expect(db.jobTables.agent_jobs[0]).toMatchObject({ agent_id: AGENT, enabled: false })
  })

  it('400 for a newly added person who is not staff at the studio', async () => {
    const res = await PATCH(req('PATCH', { recipient_ids: [ANN, RORY] }), at(AGENT, JOB))
    expect(res.status).toBe(400)
    expect(db.jobTables.agent_job_recipients.map((r) => r.profile_id)).toEqual([ANN])
  })

  it.each([
    ['a bad time', { local_time: '25:00' }],
    ['no days', { days: [] }],
    ['an unknown kind', { kind: 'nope' }],
    ['a non-boolean switch', { send_when_empty: 1 }],
    ['21 people', { recipient_ids: Array.from({ length: 21 }, (_, i) => pid(i + 10)) }],
  ])('400 for %s', async (_label, body) => {
    expect((await PATCH(req('PATCH', body), at(AGENT, JOB))).status).toBe(400)
    expect(db.jobTables.agent_jobs[0]).toMatchObject({ local_time: '07:00:00', enabled: true })
  })
})

describe('DELETE /api/settings/org-agents/[id]/jobs/[jobId]', () => {
  it('removes the job without deleting anything', async () => {
    const res = await DELETE(req('DELETE'), at(AGENT, JOB))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true })
    expect(db.jobTables.agent_jobs).toHaveLength(3)
    expect(db.jobTables.agent_jobs[0]).toMatchObject({ removed_by: ADMIN, enabled: false })
    expect(db.jobTables.agent_jobs[0].removed_at).toBeTruthy()
    expect(db.jobTables.agent_job_recipients).toHaveLength(1)
  })
})
