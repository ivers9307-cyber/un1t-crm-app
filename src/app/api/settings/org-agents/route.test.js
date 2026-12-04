// MCPAGENT.1 — the organisation's studio agents: list, create, edit, remove.
// @/lib/auth is the REAL module with only getCurrentUser mocked (as the
// org-mcp test), so the organisation-admin rule under test is the real one.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../tests/helpers/fake-db.js'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/auth', async () => {
  const actual = await vi.importActual('@/lib/auth')
  return { ...actual, getCurrentUser: vi.fn() }
})
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

import { GET, POST } from './route.js'
import { PATCH, DELETE } from './[id]/route.js'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'

const ORG = 'c0000000-0000-4000-8000-000000000001'
const OTHER_ORG = 'c0000000-0000-4000-8000-000000000002'
const LOC = 'a0000000-0000-4000-8000-000000000001'
const FOREIGN_LOC = 'a0000000-0000-4000-8000-000000000002'
const AGENT = 'e0000000-0000-4000-8000-000000000001'
const FOREIGN_AGENT = 'e0000000-0000-4000-8000-000000000002'
const NEW_AUTH_ID = 'd0000000-0000-4000-8000-000000000001'

const base = { locations: [{ id: LOC, organization_id: ORG }], activeLocation: { id: LOC, organization_id: ORG }, activeOrganization: { id: ORG } }
const ORG_ADMIN = { id: 'b0000000-0000-4000-8000-000000000001', role: 'owner', orgAdminOrgIds: [ORG], rolesByLocation: { [LOC]: 'owner' }, ...base }
const STUDIO_OWNER = { id: 'b0000000-0000-4000-8000-000000000002', role: 'owner', orgAdminOrgIds: [], rolesByLocation: { [LOC]: 'owner' }, ...base }
const MANAGER = { id: 'b0000000-0000-4000-8000-000000000003', role: 'manager', orgAdminOrgIds: [], rolesByLocation: { [LOC]: 'manager' }, ...base }

const agentRow = (id, organization_id, location_id, over = {}) => ({
  id, profile_id: `f${id.slice(1)}`, organization_id, location_id, name: 'Existing Agent', role: 'staff', permissions: {},
  may_read_pay: false, daily_spend_cap_cents: 200, enabled: true, created_at: '2026-11-01T10:00:00Z', updated_at: '2026-11-01T10:00:00Z', removed_at: null, ...over,
})

let db
function makeDb() {
  const fake = createFakeDb({ tables: {
    locations: [
      { id: LOC, organization_id: ORG, name: 'Test Studio', slug: 'test-studio', active: true },
      { id: FOREIGN_LOC, organization_id: OTHER_ORG, name: 'Elsewhere', slug: 'elsewhere', active: true },
    ],
    profiles: [],
    studio_agents: [agentRow(AGENT, ORG, LOC), agentRow(FOREIGN_AGENT, OTHER_ORG, FOREIGN_LOC, { name: 'Their Agent' })],
  } })
  fake.auth = { admin: {
    createUser: vi.fn(async () => ({ data: { user: { id: NEW_AUTH_ID } }, error: null })),
    deleteUser: vi.fn(async () => ({ data: {}, error: null })),
  } }
  return fake
}

const req = (method, body, path = '') => new Request(`http://localhost/api/settings/org-agents${path}`, {
  method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})
const withId = (id) => ({ params: Promise.resolve({ id }) })

beforeEach(() => {
  vi.clearAllMocks()
  db = makeDb()
  createServerClient.mockReturnValue(db)
  getCurrentUser.mockResolvedValue(ORG_ADMIN)
})

describe('who may manage agents', () => {
  it('401 with no session, on every method', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await GET(req('GET'))).status).toBe(401)
    expect((await POST(req('POST', { location_id: LOC, name: 'New Agent', role: 'staff' }))).status).toBe(401)
    expect((await PATCH(req('PATCH', { enabled: false }, `/${AGENT}`), withId(AGENT))).status).toBe(401)
    expect((await DELETE(req('DELETE', undefined, `/${AGENT}`), withId(AGENT))).status).toBe(401)
  })

  it.each([['a studio owner', STUDIO_OWNER], ['a manager', MANAGER]])('403 for %s who is not an organisation admin, and nothing is written', async (_label, user) => {
    getCurrentUser.mockResolvedValue(user)
    expect((await GET(req('GET'))).status).toBe(403)
    expect((await POST(req('POST', { location_id: LOC, name: 'New Agent', role: 'staff' }))).status).toBe(403)
    expect((await PATCH(req('PATCH', { enabled: false }, `/${AGENT}`), withId(AGENT))).status).toBe(403)
    expect((await DELETE(req('DELETE', undefined, `/${AGENT}`), withId(AGENT))).status).toBe(403)
    expect(db.auth.admin.createUser).not.toHaveBeenCalled()
    expect(db.tables.studio_agents[0]).toMatchObject({ enabled: true, removed_at: null })
  })

  it('an organisation admin cannot name another organisation', async () => {
    const res = await GET(req('GET', undefined, `?organization_id=${OTHER_ORG}`))
    expect(res.status).toBe(403)
  })
})

describe('GET /api/settings/org-agents', () => {
  it('lists this organisation\'s agents only, without identity ids', async () => {
    const res = await GET(req('GET'))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.success).toBe(true)
    expect(json.data.agents.map((a) => a.id)).toEqual([AGENT])
    expect(JSON.stringify(json)).not.toContain('profile_id')
  })
})

describe('POST /api/settings/org-agents', () => {
  it('creates an agent and answers it', async () => {
    const res = await POST(req('POST', { location_id: LOC, name: '  Morning Brief  ', role: 'head_coach' }))
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.data.agent).toMatchObject({ name: 'Morning Brief', role: 'head_coach', location_id: LOC, enabled: true, may_read_pay: false })
    expect(db.tables.studio_agents.at(-1)).toMatchObject({ organization_id: ORG, created_by: ORG_ADMIN.id })
  })

  it.each([
    ['owner role', { location_id: LOC, name: 'New Agent', role: 'owner' }],
    ['master role', { location_id: LOC, name: 'New Agent', role: 'master' }],
    ['a one-letter name', { location_id: LOC, name: 'A', role: 'staff' }],
    ['a 61-letter name', { location_id: LOC, name: 'x'.repeat(61), role: 'staff' }],
    ['no studio', { name: 'New Agent', role: 'staff' }],
  ])('400 for %s, and no login is made', async (_label, body) => {
    expect((await POST(req('POST', body))).status).toBe(400)
    expect(db.auth.admin.createUser).not.toHaveBeenCalled()
  })

  it('404 for a studio in another organisation', async () => {
    expect((await POST(req('POST', { location_id: FOREIGN_LOC, name: 'New Agent', role: 'staff' }))).status).toBe(404)
    expect(db.auth.admin.createUser).not.toHaveBeenCalled()
  })

  it('409 with a plain reason for a name already in use', async () => {
    const res = await POST(req('POST', { location_id: LOC, name: 'existing agent', role: 'staff' }))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ success: false, error: 'Another agent at this studio already has that name.', code: 'name_taken' })
  })

  it('409 at the limit of five', async () => {
    for (let n = 2; n <= 5; n++) db.tables.studio_agents.push(agentRow(`e0000000-0000-4000-8000-00000000010${n}`, ORG, LOC, { name: `Agent ${n}` }))
    const res = await POST(req('POST', { location_id: LOC, name: 'Sixth', role: 'staff' }))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ success: false, error: 'A studio can have up to 5 agents.', code: 'limit_reached' })
  })
})

describe('PATCH /api/settings/org-agents/[id]', () => {
  it('saves the switches, the role and the overrides', async () => {
    const res = await PATCH(req('PATCH', { enabled: false, may_read_pay: true, role: 'manager', daily_spend_cap_cents: 350, permissions: { contacts: false } }, `/${AGENT}`), withId(AGENT))
    expect(res.status).toBe(200)
    expect((await res.json()).data.agent).toMatchObject({ enabled: false, may_read_pay: true, role: 'manager', daily_spend_cap_cents: 350, permissions: { contacts: false } })
    expect(db.tables.studio_agents[0].updated_by).toBe(ORG_ADMIN.id)
  })

  it('never moves an agent, whatever the body says', async () => {
    await PATCH(req('PATCH', { location_id: FOREIGN_LOC, organization_id: OTHER_ORG, enabled: false }, `/${AGENT}`), withId(AGENT))
    expect(db.tables.studio_agents[0]).toMatchObject({ location_id: LOC, organization_id: ORG, enabled: false })
  })

  it.each([
    ['owner role', { role: 'owner' }],
    ['a ceiling above the maximum', { daily_spend_cap_cents: 5001 }],
    ['a negative ceiling', { daily_spend_cap_cents: -1 }],
    ['a non-boolean override', { permissions: { contacts: 'yes' } }],
    ['a non-boolean switch', { enabled: 'no' }],
  ])('400 for %s', async (_label, body) => {
    expect((await PATCH(req('PATCH', body, `/${AGENT}`), withId(AGENT))).status).toBe(400)
    expect(db.tables.studio_agents[0]).toMatchObject({ role: 'staff', enabled: true, daily_spend_cap_cents: 200 })
  })

  it('another organisation\'s agent, an unknown id and a malformed id are all 404, and nothing changes', async () => {
    for (const id of [FOREIGN_AGENT, 'e0000000-0000-4000-8000-0000000000ff', 'not-an-id']) {
      const res = await PATCH(req('PATCH', { enabled: false }, `/${id}`), withId(id))
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ success: false, error: 'Agent not found' })
    }
    expect(db.tables.studio_agents[1].enabled).toBe(true)
  })
})

describe('DELETE /api/settings/org-agents/[id]', () => {
  it('removes the agent without deleting anything', async () => {
    const res = await DELETE(req('DELETE', undefined, `/${AGENT}`), withId(AGENT))
    expect(res.status).toBe(200)
    expect(db.tables.studio_agents).toHaveLength(2)
    expect(db.tables.studio_agents[0]).toMatchObject({ enabled: false, removed_by: ORG_ADMIN.id })
    expect(db.tables.studio_agents[0].removed_at).toBeTruthy()
  })

  it('another organisation\'s agent is 404 and stays', async () => {
    expect((await DELETE(req('DELETE', undefined, `/${FOREIGN_AGENT}`), withId(FOREIGN_AGENT))).status).toBe(404)
    expect(db.tables.studio_agents[1].removed_at).toBeNull()
  })
})
