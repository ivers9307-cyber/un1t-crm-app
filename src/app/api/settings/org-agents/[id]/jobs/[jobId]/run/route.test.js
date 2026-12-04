// MCPAGENT.2 — "Run now": the route only stamps the request; the cron runs it.

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/auth', async () => {
  const actual = await vi.importActual('@/lib/auth')
  return { ...actual, getCurrentUser: vi.fn() }
})
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
import { POST } from './route.js'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import {
  jobWorld, jobRow, ORG_ADMIN_USER, STUDIO_OWNER_USER, AGENT, FOREIGN_AGENT, JOB, SIBLING_JOB, FOREIGN_JOB, ADMIN, pid,
} from '@/lib/studio-agents/job-tables.test-helpers.js'

const req = () => new Request(`http://localhost/api/settings/org-agents/${AGENT}/jobs/${JOB}/run`, { method: 'POST' })
const at = (id, jobId) => ({ params: Promise.resolve({ id, jobId }) })

let db
const use = (world) => { db = world; createServerClient.mockReturnValue(db); return db }

beforeEach(() => {
  vi.clearAllMocks()
  use(jobWorld())
  getCurrentUser.mockResolvedValue(ORG_ADMIN_USER)
})

describe('POST /api/settings/org-agents/[id]/jobs/[jobId]/run', () => {
  it('queues the run and says when', async () => {
    const res = await POST(req(), at(AGENT, JOB))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toEqual({ success: true, data: { queued_at: expect.any(String) } })
    expect(db.jobTables.agent_jobs[0]).toMatchObject({ run_requested_at: json.data.queued_at, run_requested_by: ADMIN })
    // Nothing runs in the request.
    expect(db.jobTables.agent_runs).toEqual([])
  })

  it('409 with a plain reason for a switched-off job', async () => {
    use(jobWorld({ jobs: [jobRow(JOB, AGENT, { enabled: false })] }))
    const res = await POST(req(), at(AGENT, JOB))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ success: false, error: 'Switch the job on before running it.', code: 'job_off' })
    expect(db.jobTables.agent_jobs[0].run_requested_at).toBeNull()
  })

  it('409 with a plain reason while the agent is switched off', async () => {
    db.tables.studio_agents.find((a) => a.id === AGENT).enabled = false
    const res = await POST(req(), at(AGENT, JOB))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ success: false, error: 'Switch the agent on before running a job.', code: 'agent_off' })
    expect(db.jobTables.agent_jobs[0].run_requested_at).toBeNull()
  })

  it('401 with no session; 403 for a studio owner who is not an organisation admin', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await POST(req(), at(AGENT, JOB))).status).toBe(401)
    getCurrentUser.mockResolvedValue(STUDIO_OWNER_USER)
    expect((await POST(req(), at(AGENT, JOB))).status).toBe(403)
    expect(db.jobTables.agent_jobs[0].run_requested_at).toBeNull()
  })

  it('404 for an agent of another organisation and for a job of another agent, and nothing is queued', async () => {
    expect((await POST(req(), at(FOREIGN_AGENT, FOREIGN_JOB))).status).toBe(404)
    for (const jobId of [SIBLING_JOB, FOREIGN_JOB, pid(88), 'not-an-id']) {
      const res = await POST(req(), at(AGENT, jobId))
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ success: false, error: 'Job not found' })
    }
    expect(db.jobTables.agent_jobs.every((j) => j.run_requested_at === null)).toBe(true)
  })
})
