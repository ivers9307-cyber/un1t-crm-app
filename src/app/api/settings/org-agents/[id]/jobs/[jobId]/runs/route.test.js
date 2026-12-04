// MCPAGENT.2 — a job's run history: outcomes, cost and tool names. Never the
// stored brief (it carries member names).

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/auth', async () => {
  const actual = await vi.importActual('@/lib/auth')
  return { ...actual, getCurrentUser: vi.fn() }
})
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
import { GET } from './route.js'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import {
  jobWorld, ORG_ADMIN_USER, STUDIO_OWNER_USER, ORG, STUDIO, AGENT, SIBLING_AGENT, FOREIGN_AGENT, JOB, SIBLING_JOB, FOREIGN_JOB, pid,
} from '@/lib/studio-agents/job-tables.test-helpers.js'

const RUN = '20000000-0000-4000-8000-000000000001'
const SIBLING_RUN = '20000000-0000-4000-8000-000000000002'
const run = (id, over = {}) => ({
  id, job_id: JOB, agent_id: AGENT, organization_id: ORG, location_id: STUDIO, local_date: '2026-11-30', trigger: 'schedule', requested_by: null,
  status: 'ok', attempts: 1, error_code: null, model: 'm', input_tokens: 1, output_tokens: 1, cost_cents: 2.25,
  result: { title: 'SECRET BRIEF', items: [{ title: 'A member name' }] }, emailed_count: 3, skipped_recipients: 1, failed_recipients: 2,
  started_at: '2026-11-30T07:00:00Z', finished_at: '2026-11-30T07:00:30Z', ...over,
})
const world = () => jobWorld({
  runs: [run(RUN), run(SIBLING_RUN, { job_id: SIBLING_JOB, agent_id: SIBLING_AGENT })],
  calls: [
    { id: pid(61), run_id: RUN, tool: 'get_classes', ok: true, error_code: null, duration_ms: 31, created_at: '2026-11-30T07:00:01Z' },
    { id: pid(62), run_id: SIBLING_RUN, tool: 'get_classes', ok: true, error_code: null, duration_ms: 8, created_at: '2026-11-30T07:00:01Z' },
  ],
})

const req = () => new Request(`http://localhost/api/settings/org-agents/${AGENT}/jobs/${JOB}/runs`)
const at = (id, jobId) => ({ params: Promise.resolve({ id, jobId }) })

let db
const use = (world) => { db = world; createServerClient.mockReturnValue(db); return db }

beforeEach(() => {
  vi.clearAllMocks()
  use(jobWorld())
  getCurrentUser.mockResolvedValue(ORG_ADMIN_USER)
})

describe('GET /api/settings/org-agents/[id]/jobs/[jobId]/runs', () => {
  it('answers the job\'s runs with their tool calls, and never the brief', async () => {
    use(world())
    const res = await GET(req(), at(AGENT, JOB))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toEqual({ success: true, data: { runs: [{
      id: RUN, trigger: 'schedule', status: 'ok', error_code: null, started_at: '2026-11-30T07:00:00Z', finished_at: '2026-11-30T07:00:30Z',
      cost_cents: 2.25, emailed_count: 3, skipped_recipients: 1, failed_recipients: 2, has_brief: false,
      calls: [{ tool: 'get_classes', ok: true, error_code: null, duration_ms: 31 }],
    }] } })
    expect(JSON.stringify(json)).not.toMatch(/SECRET BRIEF|A member name|result/)
  })

  it('401 with no session; 403 for a studio owner who is not an organisation admin', async () => {
    use(world())
    getCurrentUser.mockResolvedValue(null)
    expect((await GET(req(), at(AGENT, JOB))).status).toBe(401)
    getCurrentUser.mockResolvedValue(STUDIO_OWNER_USER)
    expect((await GET(req(), at(AGENT, JOB))).status).toBe(403)
  })

  it('404 for an agent of another organisation and for a job of another agent', async () => {
    use(world())
    expect((await GET(req(), at(FOREIGN_AGENT, FOREIGN_JOB))).status).toBe(404)
    for (const jobId of [SIBLING_JOB, FOREIGN_JOB, pid(88), 'not-an-id']) {
      const res = await GET(req(), at(AGENT, jobId))
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ success: false, error: 'Job not found' })
    }
  })

  it('500 with a fixed message when the read fails', async () => {
    use(jobWorld({ jobErrors: { agent_runs: { select: { message: 'boom' } } } }))
    const res = await GET(req(), at(AGENT, JOB))
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('boom')
  })
})
