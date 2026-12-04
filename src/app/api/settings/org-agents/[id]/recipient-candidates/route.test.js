// MCPAGENT.2 — who can be put on a job's list: the people who could be
// emailed a brief at the agent's studio now. No address leaves the server.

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
  jobWorld, ORG_ADMIN_USER, STUDIO_OWNER_USER, AGENT, FOREIGN_AGENT, ANN, OLIVE, pid,
} from '@/lib/studio-agents/job-tables.test-helpers.js'

const req = (query = '') => new Request(`http://localhost/api/settings/org-agents/${AGENT}/recipient-candidates${query}`)
const at = (id) => ({ params: Promise.resolve({ id }) })

let db
const use = (world) => { db = world; createServerClient.mockReturnValue(db); return db }

beforeEach(() => {
  vi.clearAllMocks()
  use(jobWorld())
  getCurrentUser.mockResolvedValue(ORG_ADMIN_USER)
})

describe('GET /api/settings/org-agents/[id]/recipient-candidates', () => {
  it('lists the people at the agent\'s studio who hold Contacts there, without addresses', async () => {
    const res = await GET(req(), at(AGENT))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toEqual({ success: true, data: { candidates: [
      { id: ANN, full_name: 'Ann', role: 'staff' },
      { id: OLIVE, full_name: 'Olive', role: 'owner' },
    ] } })
    expect(JSON.stringify(json)).not.toContain('example.com')
  })

  it('for the business brief, lists only people who also hold the Business dashboard (BIZBRIEF.1)', async () => {
    const res = await GET(req('?kind=business_brief'), at(AGENT))
    expect(res.status).toBe(200)
    // Ann is staff: Contacts, but not the Business dashboard.
    expect((await res.json()).data.candidates).toEqual([{ id: OLIVE, full_name: 'Olive', role: 'owner' }])
  })

  it('a kind that asks for nothing more lists everyone with Contacts; a kind that is not one is 400', async () => {
    const res = await GET(req('?kind=sales_brief'), at(AGENT))
    expect((await res.json()).data.candidates.map((p) => p.id)).toEqual([ANN, OLIVE])
    const bad = await GET(req('?kind=everything'), at(AGENT))
    expect(bad.status).toBe(400)
    expect((await bad.json()).data).toBeUndefined()
  })

  it('401 with no session; 403 for a studio owner who is not an organisation admin', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await GET(req(), at(AGENT))).status).toBe(401)
    getCurrentUser.mockResolvedValue(STUDIO_OWNER_USER)
    expect((await GET(req(), at(AGENT))).status).toBe(403)
  })

  it('another organisation\'s agent, an unknown id and a malformed id are all 404', async () => {
    for (const id of [FOREIGN_AGENT, pid(99), 'not-an-id']) {
      const res = await GET(req(), at(id))
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ success: false, error: 'Agent not found' })
    }
  })

  it('500 with a fixed message when the people cannot be read', async () => {
    use(jobWorld({ errors: { profile_locations: { select: { message: 'boom' } } } }))
    const res = await GET(req(), at(AGENT))
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('boom')
  })
})
