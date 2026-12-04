// An account id routes inbound messages to ONE studio, so a connection may not
// be saved active with an id another studio's active connection already holds.
// POST and PATCH both refuse it with a 409 and write nothing.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../tests/helpers/fake-db.js'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/auth', async () => {
  const actual = await vi.importActual('@/lib/auth')
  return { ...actual, getCurrentUser: vi.fn() }
})

import { POST } from './route.js'
import { PATCH } from './[connId]/route.js'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'

const L_OWNER = 'a0000000-0000-0000-0000-000000000001'
const L_CLAIMER = 'b0000000-0000-0000-0000-000000000002'
const OWNER_CONN = 'c0000000-0000-0000-0000-0000000000a1'
const CLAIMER_CONN = 'c0000000-0000-0000-0000-0000000000b1'

const MANAGER_CLAIMER = {
  id: 'd0000000-0000-0000-0000-000000000009', role: 'manager', profileRole: 'manager', isMaster: false,
  locations: [{ id: L_CLAIMER }], rolesByLocation: { [L_CLAIMER]: 'manager' },
  activeLocation: { id: L_CLAIMER },
}

const ownerRow = (over = {}) => ({
  id: OWNER_CONN, location_id: L_OWNER, platform: 'instagram',
  external_account_id: 'IGACCT1', is_active: true, agent_enabled: false, ...over,
})
const claimerRow = (over = {}) => ({
  id: CLAIMER_CONN, location_id: L_CLAIMER, platform: 'instagram',
  external_account_id: 'IGACCT2', is_active: true, agent_enabled: false, ...over,
})

const postReq = (id, body) => new Request(`http://localhost/api/locations/${id}/channels`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})
const patchReq = (id, connId, body) => new Request(`http://localhost/api/locations/${id}/channels/${connId}`, {
  method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})

function useDb(rows) {
  const db = createFakeDb({ tables: { channel_connections: rows } })
  createServerClient.mockReturnValue(db)
  return db
}
const activeHolders = (db, accountId) => db.tables.channel_connections
  .filter((r) => r.external_account_id === accountId && r.is_active === true)

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentUser.mockResolvedValue(MANAGER_CLAIMER)
})

describe('POST /api/locations/[id]/channels: an account id another studio holds', () => {
  it('is refused with 409 and no second active row', async () => {
    const db = useDb([ownerRow()])
    const res = await POST(
      postReq(L_CLAIMER, { platform: 'instagram', external_account_id: 'IGACCT1' }),
      { params: { id: L_CLAIMER } },
    )
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.code).toBe('account_connected_elsewhere')
    expect(db.tables.channel_connections).toHaveLength(1)
    expect(activeHolders(db, 'IGACCT1').map((r) => r.location_id)).toEqual([L_OWNER])
  })

  it('is refused when the lookup cannot be made (never saved unchecked)', async () => {
    const db = createFakeDb({
      tables: { channel_connections: [ownerRow()] },
      errors: { channel_connections: { select: { message: 'boom' } } },
    })
    createServerClient.mockReturnValue(db)
    const res = await POST(
      postReq(L_CLAIMER, { platform: 'instagram', external_account_id: 'IGACCT1' }),
      { params: { id: L_CLAIMER } },
    )
    expect(res.status).toBe(500)
    expect(db.tables.channel_connections).toHaveLength(1)
  })

  it('still saves an id nobody else holds', async () => {
    const db = useDb([ownerRow()])
    const res = await POST(
      postReq(L_CLAIMER, { platform: 'instagram', external_account_id: 'IGACCT2' }),
      { params: { id: L_CLAIMER } },
    )
    expect(res.status).toBe(200)
    expect(activeHolders(db, 'IGACCT2').map((r) => r.location_id)).toEqual([L_CLAIMER])
  })

  it('still saves an id only an INACTIVE connection elsewhere holds, or one on another platform', async () => {
    useDb([ownerRow({ is_active: false })])
    const res = await POST(
      postReq(L_CLAIMER, { platform: 'instagram', external_account_id: 'IGACCT1' }),
      { params: { id: L_CLAIMER } },
    )
    expect(res.status).toBe(200)

    const db2 = useDb([ownerRow({ platform: 'messenger' })])
    const res2 = await POST(
      postReq(L_CLAIMER, { platform: 'instagram', external_account_id: 'IGACCT1' }),
      { params: { id: L_CLAIMER } },
    )
    expect(res2.status).toBe(200)
    expect(db2.tables.channel_connections).toHaveLength(2)
  })
})

describe('PATCH /api/locations/[id]/channels/[connId]: an account id another studio holds', () => {
  const props = { params: { id: L_CLAIMER, connId: CLAIMER_CONN } }

  it('repointing a connection at it is refused with 409 and the row is unchanged', async () => {
    const db = useDb([ownerRow(), claimerRow()])
    const res = await PATCH(patchReq(L_CLAIMER, CLAIMER_CONN, { external_account_id: 'IGACCT1' }), props)
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('account_connected_elsewhere')
    expect(db.tables.channel_connections.find((r) => r.id === CLAIMER_CONN).external_account_id).toBe('IGACCT2')
  })

  it('switching a connection that holds it back on is refused with 409', async () => {
    const db = useDb([ownerRow(), claimerRow({ external_account_id: 'IGACCT1', is_active: false })])
    const res = await PATCH(patchReq(L_CLAIMER, CLAIMER_CONN, { is_active: true }), props)
    expect(res.status).toBe(409)
    expect(activeHolders(db, 'IGACCT1').map((r) => r.location_id)).toEqual([L_OWNER])
  })

  it('an edit that leaves the id and the switch as they are is never refused', async () => {
    // Two studios already hold the id: renaming one of them is still allowed.
    const db = useDb([ownerRow(), claimerRow({ external_account_id: 'IGACCT1' })])
    const res = await PATCH(
      patchReq(L_CLAIMER, CLAIMER_CONN, { label: 'Renamed', external_account_id: 'IGACCT1', is_active: true }),
      props,
    )
    expect(res.status).toBe(200)
    expect(db.tables.channel_connections.find((r) => r.id === CLAIMER_CONN).label).toBe('Renamed')
  })

  it('repointing at an id nobody else holds still saves', async () => {
    const db = useDb([ownerRow(), claimerRow()])
    const res = await PATCH(patchReq(L_CLAIMER, CLAIMER_CONN, { external_account_id: 'IGACCT3' }), props)
    expect(res.status).toBe(200)
    expect(db.tables.channel_connections.find((r) => r.id === CLAIMER_CONN).external_account_id).toBe('IGACCT3')
  })
})
