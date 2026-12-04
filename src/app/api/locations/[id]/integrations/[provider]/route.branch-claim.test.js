// The Glofox webhook finds its studio by the payload's branch id, so a branch
// id belongs to one studio. PUT /api/locations/[id]/integrations/glofox refuses
// (409, nothing written) a save that CHANGES the branch id to one another
// studio already holds, in the registry or in its legacy settings.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../../tests/helpers/fake-db.js'

vi.mock('@/lib/auth', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, getCurrentUser: vi.fn() }
})
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/log', () => ({ logInfo: vi.fn(), logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/audit', () => ({ logAuditEvent: vi.fn(async () => ({ logged: true })) }))
vi.mock('@/lib/membership/state-for-page', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, resetMembershipStateCache: vi.fn() }
})

import { PUT } from './route.js'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'

const L_OWNER = 'a0000000-0000-0000-0000-000000000001'
const L_CLAIMER = 'b0000000-0000-0000-0000-000000000002'

const CLAIMER_ADMIN = {
  id: 'd0000000-0000-0000-0000-000000000009', isMaster: false, role: 'manager', profileRole: 'manager',
  rolesByLocation: { [L_CLAIMER]: 'manager' }, locations: [{ id: L_CLAIMER }],
}

const location = (id, glofox) => ({
  id, name: `Studio ${id.slice(0, 1)}`, features: {}, membership_source: 'none',
  settings: glofox ? { glofox } : {},
})
const ownerRegistryRow = () => ({
  id: 'c0000000-0000-0000-0000-0000000000a1', location_id: L_OWNER, platform: 'glofox',
  status: 'connected', is_active: true, external_account_id: 'BR1',
  access_token: 'owner-key', app_secret: 'owner-secret', config: {},
})

const req = (body) => ({ json: async () => body })
const props = (id) => ({ params: Promise.resolve({ id, provider: 'glofox' }) })

function useDb(tables) {
  const db = createFakeDb({ tables })
  createServerClient.mockReturnValue(db)
  return db
}
const holders = (db) => db.tables.channel_connections
  .filter((r) => r.platform === 'glofox' && r.external_account_id === 'BR1' && r.is_active === true)
  .map((r) => r.location_id)
const claimerSlice = (db) => db.tables.locations.find((l) => l.id === L_CLAIMER).settings?.glofox

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentUser.mockResolvedValue(CLAIMER_ADMIN)
})

describe('PUT integrations/glofox: a branch id another studio holds', () => {
  it('is refused with 409 when the other studio holds it in an active registry row', async () => {
    const db = useDb({
      locations: [location(L_OWNER, { branch_id: 'BR1', webhook_secret: 'owner-secret' }), location(L_CLAIMER)],
      channel_connections: [ownerRegistryRow()],
    })
    const res = await PUT(req({ branch_id: 'BR1', webhook_secret: 'claimer-secret' }), props(L_CLAIMER))
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.code).toBe('branch_connected_elsewhere')
    expect(claimerSlice(db)).toBeUndefined()
    expect(holders(db)).toEqual([L_OWNER])
  })

  it('is refused with 409 when the other studio holds it only in its legacy settings', async () => {
    const db = useDb({
      locations: [location(L_OWNER, { branch_id: 'BR1' }), location(L_CLAIMER)],
      channel_connections: [],
    })
    const res = await PUT(req({ branch_id: 'BR1', webhook_secret: 'claimer-secret' }), props(L_CLAIMER))
    expect(res.status).toBe(409)
    expect(claimerSlice(db)).toBeUndefined()
    expect(holders(db)).toEqual([])
  })

  it('is refused when the check cannot be made', async () => {
    const db = createFakeDb({
      tables: { locations: [location(L_OWNER, { branch_id: 'BR1' }), location(L_CLAIMER)], channel_connections: [] },
      errors: { channel_connections: { select: { message: 'boom' } } },
    })
    createServerClient.mockReturnValue(db)
    const res = await PUT(req({ branch_id: 'BR1' }), props(L_CLAIMER))
    expect(res.status).toBe(500)
    expect(claimerSlice(db)).toBeUndefined()
  })

  it('a branch id nobody else holds still saves', async () => {
    const db = useDb({
      locations: [location(L_OWNER, { branch_id: 'BR1' }), location(L_CLAIMER)],
      channel_connections: [ownerRegistryRow()],
    })
    const res = await PUT(req({ branch_id: 'BR2', webhook_secret: 'claimer-secret' }), props(L_CLAIMER))
    expect(res.status).toBe(200)
    expect(claimerSlice(db)).toMatchObject({ branch_id: 'BR2' })
  })

  it('a save that leaves the branch id as it is is never refused, even where two studios already hold it', async () => {
    const db = useDb({
      locations: [
        location(L_OWNER, { branch_id: 'BR1' }),
        location(L_CLAIMER, { branch_id: 'BR1', webhook_secret: 'claimer-secret' }),
      ],
      channel_connections: [ownerRegistryRow()],
    })
    const res = await PUT(req({ branch_id: 'BR1', namespace: 'studio-ns' }), props(L_CLAIMER))
    expect(res.status).toBe(200)
    expect(claimerSlice(db)).toMatchObject({ branch_id: 'BR1', namespace: 'studio-ns' })
  })
})
