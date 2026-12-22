// CLASSCOACH.2 — the class coach settings route, through the real withAuth.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn() }))
vi.mock('@/lib/un1t-online-write', () => ({ createUn1tWriter: vi.fn() }))
vi.mock('@/lib/un1t-online-settings', () => ({ readUn1tWriteSettings: vi.fn(async () => ({ settings: { classCoachesEnabled: false, writesEnabled: true } })) }))
vi.mock('@/lib/location-settings', () => ({ mergeLocationSettings: vi.fn() }))

const { getCurrentUser } = await import('@/lib/auth')
const { createServerClient } = await import('@/lib/supabase')
const { createUn1tWriter } = await import('@/lib/un1t-online-write')
const { mergeLocationSettings } = await import('@/lib/location-settings')
const { GET, PATCH } = await import('./route.js')

const L1 = 'a0000000-0000-4000-8000-000000000001'
const L2 = 'b0000000-0000-4000-8000-000000000002'
const P1 = 'c0000000-0000-4000-8000-000000000003'
const P9 = 'c0000000-0000-4000-8000-000000000009'
const U1 = 'd0000000-0000-4000-8000-000000000004'
const U9 = 'd0000000-0000-4000-8000-000000000009'

const userAs = (role) => ({
  id: 'u1', role, profileRole: role, isMaster: role === 'master',
  activeLocation: { id: L1, features: {} }, activeAssignment: { role, permissions: {} },
  rolesByLocation: { [L1]: role }, assignmentsByLocation: { [L1]: { role, permissions: {} } },
  locations: [{ id: L1, role, features: {} }],
})

let writes
let upsertError
function fakeDb() {
  const rows = {
    un1t_coach_links: [{ profile_id: P1, un1t_user_id: U1 }],
    profile_locations: [{ profile_id: P1 }],
    profiles: [{ id: P1, full_name: 'Alex Example' }],
  }
  return {
    from(table) {
      const c = { table, op: 'select', filters: [] }
      const b = {
        upsert: (row) => { c.op = 'upsert'; c.row = row; writes.push(c); return b },
        then: (ok, no) => Promise.resolve(c.op === 'upsert' ? { error: upsertError } : { data: rows[table] ?? [], error: null }).then(ok, no),
      }
      for (const m of ['select', 'in', 'is', 'neq', 'not', 'order']) b[m] = () => b
      b.eq = (k, v) => { c.filters.push([k, v]); return b }
      return b
    },
  }
}
const ctx = (id = L1) => ({ params: Promise.resolve({ id }) })
const patch = (body, id) => PATCH(new Request('http://localhost/x', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), ctx(id))
const get = (id) => GET(new Request('http://localhost/x'), ctx(id))

beforeEach(() => {
  vi.clearAllMocks()
  writes = []
  upsertError = null
  getCurrentUser.mockResolvedValue(userAs('master'))
  createServerClient.mockImplementation(fakeDb)
  createUn1tWriter.mockResolvedValue({ readAll: async () => [{ id: U1, name: 'Alex E', email: 'alex@example.test', status: 'active' }] })
  mergeLocationSettings.mockImplementation(async (_db, _id, mutate) => {
    const next = mutate({ un1t_online: { writes_enabled: true, keep: 1 } })
    return { ok: true, settings: next }
  })
})

describe('class coach settings', () => {
  it('is for masters, and never names a studio that is not theirs', async () => {
    getCurrentUser.mockResolvedValue(userAs('owner'))
    expect((await get()).status).toBe(403)
    expect((await patch({ enabled: true })).status).toBe(403)
    expect((await get(L2)).status).toBe(404)
    getCurrentUser.mockResolvedValue(null)
    expect((await get()).status).toBe(401)
    expect(writes).toEqual([])
  })

  it('lists staff with their match, and coaches without an email', async () => {
    const { data } = await (await get()).json()
    expect(data).toEqual({
      enabled: false, writes_enabled: true,
      staff: [{ id: P1, name: 'Alex Example', un1t_user_id: U1 }],
      coaches: [{ id: U1, name: 'Alex E', active: true }],
    })
  })

  it('answers with coaches null when un1t.online does not', async () => {
    createUn1tWriter.mockRejectedValue(new Error('down'))
    expect((await (await get()).json()).data.coaches).toBeNull()
  })

  it('saves the switch beside the other settings, and refuses it with writes off', async () => {
    expect((await patch({ enabled: true })).status).toBe(200)
    expect(mergeLocationSettings.mock.calls[0][2]({ a: 1, un1t_online: { writes_enabled: true, keep: 1 } }))
      .toEqual({ a: 1, un1t_online: { writes_enabled: true, keep: 1, class_coaches_enabled: true } })
    mergeLocationSettings.mockImplementation(async (_db, _id, mutate) => ({ ok: true, settings: mutate({}) }))
    expect((await patch({ enabled: true })).status).toBe(400)
    expect((await patch({ enabled: false })).status).toBe(200)
  })

  it('saves a match for this studio only between its own staff and coaches', async () => {
    expect((await patch({ link: { profile_id: P1, un1t_user_id: U1 } })).status).toBe(200)
    expect(writes[0].row).toMatchObject({ location_id: L1, profile_id: P1, un1t_user_id: U1, updated_by: 'u1' })
    expect((await patch({ link: { profile_id: P9, un1t_user_id: U1 } })).status).toBe(400)
    expect((await patch({ link: { profile_id: P1, un1t_user_id: U9 } })).status).toBe(400)
    expect(writes).toHaveLength(1)
    upsertError = { code: '23505' }
    expect((await patch({ link: { profile_id: P1, un1t_user_id: U1 } })).status).toBe(409)
  })

  it('remembers "Not a coach there", so the name match never undoes it', async () => {
    expect((await patch({ link: { profile_id: P1, un1t_user_id: null } })).status).toBe(200)
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({ op: 'upsert', row: { location_id: L1, profile_id: P1, un1t_user_id: null, updated_by: 'u1' } })
    expect((await patch({ link: { profile_id: P9, un1t_user_id: null } })).status).toBe(400)
  })
})
