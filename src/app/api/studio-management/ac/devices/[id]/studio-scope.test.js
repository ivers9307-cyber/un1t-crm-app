// The AC routes that name a unit by id (read, turn on, turn off, extend)
// judge Studio Management at the UNIT's own studio, through the real withAuth
// wrapper and the real dispatcher. withAuth judges the key at the caller's
// active studio; the unit may sit at another of their studios, where the key
// (per-user override, role template or the studio's feature switch) can be
// off. A unit at a studio the caller cannot manage answers 404, and nothing
// reaches the vendor. A widget token is one studio: it never reaches another
// studio's unit.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../../tests/helpers/fake-db.js'
import { person, LOC_A, LOC_B, ORG } from '../../../../../../../tests/helpers/role-sweep-callers.js'

const vendor = vi.hoisted(() => ({
  setPodState: vi.fn(async () => ({ on: true })),
  turnPodOff: vi.fn(async () => ({ on: false })),
  getPodState: vi.fn(async () => ({ on: true })),
}))

vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/audit', () => ({ logAuditEvent: vi.fn(async () => ({ logged: true })) }))
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/sensibo', () => ({
  ...vendor,
  buildTurnOnState: (s) => ({ on: true, ...s }),
  buildTurnOffState: (s) => ({ on: false, ...s }),
}))
vi.mock('@/lib/thinq', () => ({}))

const { getCurrentUser } = await import('@/lib/auth')
const { createServerClient } = await import('@/lib/supabase')
const { hashWidgetToken } = await import('@/lib/widget-token')
const { POST: turnOn } = await import('./turn-on/route.js')
const { POST: turnOff } = await import('./turn-off/route.js')
const { POST: extend } = await import('./extend/route.js')
const { GET: read } = await import('./route.js')

const D_A = 'dddddddd-0000-4000-8000-00000000000a'
const D_B = 'dddddddd-0000-4000-8000-00000000000b'
const WIDGET_TOKEN = 'rwt_studio_scope_test_token'

const offAtB = { studio_management: false }
// Manager at both studios (so the AC allowlist resolves to every unit at
// each); Studio Management is switched off for them at B.
const keyOffAtB = (active = LOC_A) => person({ [LOC_A]: { role: 'manager' }, [LOC_B]: { role: 'manager', permissions: offAtB } }, active)
const featureOffAtB = person({ [LOC_A]: { role: 'manager' }, [LOC_B]: { role: 'manager', features: offAtB } }, LOC_A)
const onAtBoth = person({ [LOC_A]: { role: 'manager' }, [LOC_B]: { role: 'manager' } }, LOC_A)

const device = (id, locationId) => ({
  id, location_id: locationId, label: `Unit ${id.slice(-1)}`, provider: 'sensibo', provider_device_id: `pod-${id.slice(-1)}`,
  default_mode: 'cool', default_temp_c: 18, default_fan: 'high', session_minutes: 60, enabled: true,
})

let db
const seed = ({ permissionsAtB = offAtB, sessions = [] } = {}) => createFakeDb({
  tables: {
    locations: [
      { id: LOC_A, organization_id: ORG, name: 'Studio A', features: {}, sensibo_api_key: 'test-sensibo-key-a' },
      { id: LOC_B, organization_id: ORG, name: 'Studio B', features: {}, sensibo_api_key: 'test-sensibo-key-b' },
    ],
    profiles: [{ id: 'user-1', email: 'coach.one@example.test', full_name: 'Coach One', role: 'staff', active: true }],
    profile_locations: [
      { profile_id: 'user-1', location_id: LOC_A, role: 'manager', permissions: {}, ac_device_ids: null },
      { profile_id: 'user-1', location_id: LOC_B, role: 'manager', permissions: permissionsAtB, ac_device_ids: null },
    ],
    ac_devices: [device(D_A, LOC_A), device(D_B, LOC_B)],
    ac_sessions: sessions,
    ac_external_starts: [],
    channel_connections: [],
    location_role_permissions: [],
    widget_tokens: [{ id: 'eeeeeeee-0000-4000-8000-000000000001', profile_id: 'user-1', location_id: LOC_A, token_hash: hashWidgetToken(WIDGET_TOKEN), revoked_at: null }],
  },
})

const call = (handler, id, { method = 'POST', headers = {} } = {}) =>
  handler(new Request(`http://localhost/api/studio-management/ac/devices/${id}`, { method, headers }), { params: Promise.resolve({ id }) })
const liveSession = (deviceId, locationId) => ({
  id: 'ffffffff-0000-4000-8000-000000000001', device_id: deviceId, location_id: locationId, status: 'on',
  started_at: '2026-12-01T10:00:00Z', auto_off_at: '2099-01-01T00:00:00Z', started_by: 'user-1',
})

beforeEach(() => {
  vi.clearAllMocks()
  db = seed()
  createServerClient.mockImplementation(() => db)
})

describe('AC unit by id — Studio Management is judged at the unit\'s studio', () => {
  it('turn-on: a unit at a studio where the key is off for the caller is 404, nothing sent or recorded', async () => {
    getCurrentUser.mockResolvedValue(keyOffAtB())
    const res = await call(turnOn, D_B)
    expect(res.status).toBe(404)
    expect((await res.json()).success).toBe(false)
    expect(vendor.setPodState).not.toHaveBeenCalled()
    expect(db.tables.ac_sessions).toHaveLength(0)
  })

  it('turn-off, extend and read are refused the same way', async () => {
    db = seed({ sessions: [liveSession(D_B, LOC_B)] })
    getCurrentUser.mockResolvedValue(keyOffAtB())
    expect((await call(turnOff, D_B)).status).toBe(404)
    expect((await call(extend, D_B)).status).toBe(404)
    expect((await call(read, D_B, { method: 'GET' })).status).toBe(404)
    expect(vendor.turnPodOff).not.toHaveBeenCalled()
    expect(db.tables.ac_sessions[0]).toMatchObject({ status: 'on', auto_off_at: '2099-01-01T00:00:00Z' })
  })

  it('the studio\'s own feature switch is judged at the unit\'s studio too', async () => {
    db = seed({ permissionsAtB: {} })
    getCurrentUser.mockResolvedValue(featureOffAtB)
    expect((await call(turnOn, D_B)).status).toBe(404)
    expect(vendor.setPodState).not.toHaveBeenCalled()
  })

  it('control: with that studio active, withAuth already answers 403', async () => {
    getCurrentUser.mockResolvedValue(keyOffAtB(LOC_B))
    expect((await call(turnOn, D_B)).status).toBe(403)
    expect(vendor.setPodState).not.toHaveBeenCalled()
  })

  it('a unit at the active studio still turns on and off', async () => {
    getCurrentUser.mockResolvedValue(keyOffAtB())
    const on = await call(turnOn, D_A)
    expect(on.status).toBe(200)
    expect(vendor.setPodState).toHaveBeenCalledWith('test-sensibo-key-a', 'pod-a', expect.objectContaining({ on: true }))
    expect(db.tables.ac_sessions).toHaveLength(1)
    expect(db.tables.ac_sessions[0]).toMatchObject({ device_id: D_A, location_id: LOC_A })
    expect((await call(read, D_A, { method: 'GET' })).status).toBe(200)
    expect((await call(extend, D_A)).status).toBe(200)
    expect((await call(turnOff, D_A)).status).toBe(200)
  })

  it('a caller who holds the key at both studios still reaches the other studio\'s unit', async () => {
    db = seed({ permissionsAtB: {} })
    getCurrentUser.mockResolvedValue(onAtBoth)
    expect((await call(turnOn, D_B)).status).toBe(200)
    expect(db.tables.ac_sessions[0]).toMatchObject({ device_id: D_B, location_id: LOC_B })
  })

  it('a widget token for one studio never reaches another studio\'s unit, and still works at its own', async () => {
    db = seed({ permissionsAtB: {} })
    getCurrentUser.mockResolvedValue(null)
    const headers = { authorization: `Bearer ${WIDGET_TOKEN}` }
    expect((await call(turnOn, D_B, { headers })).status).toBe(404)
    expect((await call(turnOff, D_B, { headers })).status).toBe(404)
    expect(vendor.setPodState).not.toHaveBeenCalled()
    expect(vendor.turnPodOff).not.toHaveBeenCalled()
    expect((await call(turnOn, D_A, { headers })).status).toBe(200)
    expect(vendor.setPodState).toHaveBeenCalledTimes(1)
  })
})
