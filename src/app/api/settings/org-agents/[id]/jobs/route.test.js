// MCPAGENT.2 — an agent's jobs: list and create. @/lib/auth is the REAL
// module with only getCurrentUser mocked (as the org-agents test), so the
// organisation-admin rule under test is the real one.

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/auth', async () => {
  const actual = await vi.importActual('@/lib/auth')
  return { ...actual, getCurrentUser: vi.fn() }
})
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
import { GET, POST } from './route.js'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import {
  jobWorld, jobRow, ORG_ADMIN_USER, STUDIO_OWNER_USER, AGENT, FOREIGN_AGENT, JOB, ADMIN, ANN, OLIVE, RORY, pid,
} from '@/lib/studio-agents/job-tables.test-helpers.js'

const req = (method, body) => new Request(`http://localhost/api/settings/org-agents/${AGENT}/jobs`, {
  method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})
const at = (id) => ({ params: Promise.resolve({ id }) })
const body = (over = {}) => ({ kind: 'todays_classes', local_time: '07:30', days: [1, 2, 3], recipient_ids: [ANN, OLIVE], ...over })

let db
const use = (world) => { db = world; createServerClient.mockReturnValue(db); return db }

beforeEach(() => {
  vi.clearAllMocks()
  use(jobWorld())
  getCurrentUser.mockResolvedValue(ORG_ADMIN_USER)
})

describe('who may manage an agent\'s jobs', () => {
  it('401 with no session', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await GET(req('GET'), at(AGENT))).status).toBe(401)
    expect((await POST(req('POST', body()), at(AGENT))).status).toBe(401)
  })

  it('403 for a studio owner who is not an organisation admin, and nothing is written', async () => {
    getCurrentUser.mockResolvedValue(STUDIO_OWNER_USER)
    expect((await GET(req('GET'), at(AGENT))).status).toBe(403)
    expect((await POST(req('POST', body()), at(AGENT))).status).toBe(403)
    expect(db.jobTables.agent_jobs).toHaveLength(3)
  })

  it('another organisation\'s agent, an unknown id, a malformed id and a removed agent are all the same 404', async () => {
    for (const id of [FOREIGN_AGENT, pid(99), 'not-an-id']) {
      for (const res of [await GET(req('GET'), at(id)), await POST(req('POST', body()), at(id))]) {
        expect(res.status).toBe(404)
        expect(await res.json()).toEqual({ success: false, error: 'Agent not found' })
      }
    }
    db.tables.studio_agents[0].removed_at = '2026-11-20T10:00:00Z'
    expect((await GET(req('GET'), at(AGENT))).status).toBe(404)
    expect(db.jobTables.agent_jobs).toHaveLength(3)
  })
})

describe('GET /api/settings/org-agents/[id]/jobs', () => {
  it('lists this agent\'s jobs and the kinds a job can be', async () => {
    const res = await GET(req('GET'), at(AGENT))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.success).toBe(true)
    expect(json.data.jobs).toEqual([{
      id: JOB, kind: 'todays_classes', kind_label: "Today's classes (test)", local_time: '07:00', days: [1, 2, 3, 4, 5],
      send_when_empty: false, enabled: true, run_requested_at: null, recipients: [{ id: ANN, full_name: 'Ann', qualifies: true }], last_run: null,
    }])
    expect(json.data.kinds).toEqual([
      expect.objectContaining({ key: 'todays_classes', label: "Today's classes (test)" }),
      expect.objectContaining({ key: 'sales_brief', label: 'Morning sales brief', reader_permission_label: null }),
      // BIZBRIEF.1 — the picker says what a reader of this kind must also hold.
      expect.objectContaining({ key: 'business_brief', label: 'Weekly business brief', reader_permission_label: 'Dashboard · Business' }),
    ])
    expect(JSON.stringify(json)).not.toMatch(/example\.com|instructions/)
  })

  it('500 with a fixed message when the read fails', async () => {
    use(jobWorld({ jobErrors: { agent_jobs: { select: { message: 'boom' } } } }))
    const res = await GET(req('GET'), at(AGENT))
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('boom')
  })
})

describe('POST /api/settings/org-agents/[id]/jobs', () => {
  it('creates the job for the agent in the URL and answers it', async () => {
    const res = await POST(req('POST', body({ agent_id: FOREIGN_AGENT })), at(AGENT))
    expect(res.status).toBe(201)
    const { data } = await res.json()
    expect(data.job).toMatchObject({ kind: 'todays_classes', local_time: '07:30', days: [1, 2, 3], enabled: true, send_when_empty: false })
    expect(data.job.recipients.map((r) => r.id)).toEqual([ANN, OLIVE])
    expect(db.jobTables.agent_jobs.at(-1)).toMatchObject({ agent_id: AGENT, created_by: ADMIN })
  })

  it.each([
    ['an unknown kind', { kind: 'brief_from_nowhere' }],
    ['no kind', { kind: undefined }],
    ['a time with seconds', { local_time: '07:30:00' }],
    ['a time past midnight', { local_time: '24:00' }],
    ['a one-digit hour', { local_time: '7:30' }],
    ['no days', { days: [] }],
    ['a repeated day', { days: [1, 1] }],
    ['day 0', { days: [0] }],
    ['day 8', { days: [8] }],
    ['a fractional day', { days: [1.5] }],
    ['a typed address for a person', { recipient_ids: ['ann@example.com'] }],
    ['21 people', { recipient_ids: Array.from({ length: 21 }, (_, i) => pid(i + 10)) }],
    ['a non-boolean switch', { enabled: 'yes' }],
  ])('400 for %s, and nothing is written', async (_label, over) => {
    expect((await POST(req('POST', body(over)), at(AGENT))).status).toBe(400)
    expect(db.jobTables.agent_jobs).toHaveLength(3)
  })

  it('400 with a plain reason for a person who is not staff at the studio', async () => {
    const res = await POST(req('POST', body({ recipient_ids: [ANN, RORY] })), at(AGENT))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ success: false, error: 'Everyone on the list must work at this studio and have Contacts there.' })
    expect(db.jobTables.agent_jobs).toHaveLength(3)
  })

  // BIZBRIEF.1 — Ann is staff: Contacts, but not the Business dashboard. The
  // reason names the permission she is missing, not only Contacts.
  it('400 for the business brief names the Business dashboard when a person lacks it', async () => {
    const res = await POST(req('POST', body({ kind: 'business_brief', recipient_ids: [ANN] })), at(AGENT))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ success: false, error: 'Everyone on the list must work at this studio and have Contacts and Dashboard · Business there.' })
    expect(db.jobTables.agent_jobs).toHaveLength(3)
  })

  it('409 for the sixth job', async () => {
    use(jobWorld({ jobs: [1, 2, 3, 4, 5].map((n) => jobRow(`10000000-0000-4000-8000-00000000010${n}`, AGENT)), recipients: [] }))
    const res = await POST(req('POST', body()), at(AGENT))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ success: false, error: 'An agent can have up to 5 jobs.', code: 'limit_reached' })
    expect(db.jobTables.agent_jobs).toHaveLength(5)
  })
})
