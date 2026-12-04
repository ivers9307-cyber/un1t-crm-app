// BRIEFRESEND.1 — "Send again": a stored brief goes to one person on the
// job's list, judged as the scheduled send judges them, and to nobody else.

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/auth', async () => {
  const actual = await vi.importActual('@/lib/auth')
  return { ...actual, getCurrentUser: vi.fn() }
})
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/postmark', () => ({ sendTransactionalEmail: vi.fn(async () => ({ messageId: 'm' })) }))
vi.mock('@/lib/location-branding', () => ({ getLocationBranding: vi.fn(async () => ({ companyName: 'Test Brand', shortName: 'Test Brand', logoUrl: null })) }))
vi.mock('@/lib/studio-agents/tool-door', () => ({ agentAccessOn: vi.fn(async () => true) }))
import { POST } from './route.js'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { sendTransactionalEmail } from '@/lib/postmark'
import { agentAccessOn } from '@/lib/studio-agents/tool-door'
import {
  jobWorld, ORG_ADMIN_USER, STUDIO_OWNER_USER, AGENT, FOREIGN_AGENT, JOB, SIBLING_JOB, FOREIGN_JOB, ADMIN, STUDIO, ANN, OLIVE, OLGA, pid,
} from '@/lib/studio-agents/job-tables.test-helpers.js'

const RUN = '20000000-0000-4000-8000-000000000001'
const SIBLING_RUN = '20000000-0000-4000-8000-000000000002'
const DOC = {
  kind: 'todays_classes', title: "Today's classes", local_date: '2026-12-02', studio_name: 'Test Studio', agent_name: 'Agent',
  plain: false, empty: false, summary: 'Two classes are nearly full.', items: [{ id: 'a', title: '07:00 Strength', meta: [], advice: 'Offer the last two.' }],
}
const runRow = (id, job_id, agent_id, over = {}) => ({ id, job_id, agent_id, status: 'ok', brief_status: 'ok', result: DOC, emailed_count: 1, ...over })
const listed = (...ids) => ids.map((profile_id) => ({ job_id: JOB, profile_id, added_by: ADMIN, created_at: '2026-11-02T10:00:00Z' }))

const req = (body) => new Request('http://localhost/x', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const at = (id, jobId, runId) => ({ params: Promise.resolve({ id, jobId, runId }) })

let db
const use = (world) => { db = world; createServerClient.mockReturnValue(db); return db }

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NEXT_PUBLIC_APP_URL = 'https://crm.example.test'
  agentAccessOn.mockResolvedValue(true)
  use(jobWorld({ recipients: listed(ANN, OLIVE, OLGA), runs: [runRow(RUN, JOB, AGENT), runRow(SIBLING_RUN, SIBLING_JOB, 'e0000000-0000-4000-8000-000000000003')] }))
  getCurrentUser.mockResolvedValue(ORG_ADMIN_USER)
})

describe('POST /api/settings/org-agents/[id]/jobs/[jobId]/runs/[runId]/resend', () => {
  it('emails the stored brief to that one person and answers only their name', async () => {
    const res = await POST(req({ profile_id: ANN }), at(AGENT, JOB, RUN))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { sent_to: 'Ann' } })
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(1)
    const sent = sendTransactionalEmail.mock.calls[0][0]
    expect(sent).toMatchObject({ to: expect.stringContaining('@'), locationId: STUDIO, tag: 'agent-brief' })
    expect(sent.htmlBody).toContain('07:00 Strength')
    expect(sent.htmlBody).toContain(`https://crm.example.test/briefs/${RUN}`)
    // The run is as it was: nothing is counted.
    expect(db.jobTables.agent_runs[0].emailed_count).toBe(1)
  })

  it('refuses a person who is not on the list, or is on it and no longer qualifies, and sends nothing', async () => {
    for (const profile_id of [pid(3), OLGA, pid(77)]) {
      const res = await POST(req({ profile_id }), at(AGENT, JOB, RUN))
      expect(res.status).toBe(409)
      expect((await res.json()).code).toBe('not_on_list')
    }
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })

  it('409 for a run that holds no brief', async () => {
    for (const over of [{ result: null }, { brief_status: null }]) {
      use(jobWorld({ recipients: listed(ANN), runs: [runRow(RUN, JOB, AGENT, over)] }))
      const res = await POST(req({ profile_id: ANN }), at(AGENT, JOB, RUN))
      expect(res.status).toBe(409)
      expect((await res.json()).code).toBe('no_brief')
    }
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })

  it('409 while Agent access is off', async () => {
    agentAccessOn.mockResolvedValue(false)
    const res = await POST(req({ profile_id: ANN }), at(AGENT, JOB, RUN))
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('agent_access_off')
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })

  it('502 when the email could not be sent', async () => {
    sendTransactionalEmail.mockRejectedValueOnce(new Error('postmark down'))
    const res = await POST(req({ profile_id: ANN }), at(AGENT, JOB, RUN))
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ success: false, error: 'The email could not be sent just now.' })
  })

  it('400 for a body with no person id, or an address in its place', async () => {
    expect((await POST(req({}), at(AGENT, JOB, RUN))).status).toBe(400)
    expect((await POST(req({ profile_id: 'ann@example.com' }), at(AGENT, JOB, RUN))).status).toBe(400)
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })

  it('401 with no session; 403 for a studio owner who is not an organisation admin', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await POST(req({ profile_id: ANN }), at(AGENT, JOB, RUN))).status).toBe(401)
    getCurrentUser.mockResolvedValue(STUDIO_OWNER_USER)
    expect((await POST(req({ profile_id: ANN }), at(AGENT, JOB, RUN))).status).toBe(403)
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })

  it('404 for another organisation\'s agent, another agent\'s job, and a run of another job', async () => {
    expect((await POST(req({ profile_id: ANN }), at(FOREIGN_AGENT, FOREIGN_JOB, RUN))).status).toBe(404)
    expect((await POST(req({ profile_id: ANN }), at(AGENT, SIBLING_JOB, SIBLING_RUN))).status).toBe(404)
    for (const runId of [SIBLING_RUN, pid(88), 'not-an-id']) {
      const res = await POST(req({ profile_id: ANN }), at(AGENT, JOB, runId))
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ success: false, error: 'Run not found' })
    }
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })
})
