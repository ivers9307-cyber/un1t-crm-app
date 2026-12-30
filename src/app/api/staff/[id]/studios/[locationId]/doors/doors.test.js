// ONBOARD.2 — "Turn on doors". Invented names.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '../../../../../../../../tests/helpers/fake-db.js'

const h = vi.hoisted(() => ({ user: null, db: null }))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig()), getCurrentUser: vi.fn(async () => h.user) }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => h.db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/audit', () => ({ logAuditEvent: vi.fn(async () => ({})) }))
vi.mock('@/lib/unifi-access', async (orig) => ({ ...(await orig()), getUnifiConfig: vi.fn(async () => ({ configured: true })), findOrCreateUnifiUser: vi.fn(async () => 'u-new'), syncUnifiUserPolicyForRole: vi.fn(async () => ({})), revokeUnifiUserPolicies: vi.fn() }))

import { POST } from './route.js'
import { syncStaffAssignments } from '@/lib/staff-write'
import { getUnifiConfig, syncUnifiUserPolicyForRole } from '@/lib/unifi-access'
import { logAuditEvent } from '@/lib/audit'

const A = 'a0000000-0000-4000-8000-000000000001'
const B = 'a0000000-0000-4000-8000-000000000002'
const go = (id, locationId = A) => POST(new Request('http://localhost/x', { method: 'POST' }), { params: Promise.resolve({ id, locationId }) })
const link = (id) => h.db.tables.profile_locations.find((l) => l.id === id)

beforeEach(() => {
  vi.clearAllMocks()
  h.user = { id: 'me', full_name: 'Olive Owner', role: 'owner', isMaster: false, rolesByLocation: { [A]: 'owner', [B]: 'manager' }, locations: [{ id: A }, { id: B }], activeLocation: { id: B } }
  const p = (id, over = {}) => ({ id, full_name: `Person ${id}`, email: `${id}@example.test`, role: 'staff', employment_type: 'fte', active: true, deleted_at: null, is_service_account: false, unifi_door_access: false, ...over })
  const l = (id, profile_id, location_id, over = {}) => ({ id, profile_id, location_id, role: 'staff', is_default: true, permissions: { orders: true }, unifi_door_access: false, unifi_user_id: null, position: 'coach', ...over })
  h.db = createFakeDb({ tables: {
    locations: [{ id: A, name: 'North', organization_id: 'o1', timezone: 'Europe/Dublin', settings: {} }, { id: B, name: 'South', organization_id: 'o1', timezone: 'Europe/Dublin', settings: {} }],
    profiles: [p('ready'), p('unsigned'), p('closed', { active: false }), p('me', { role: 'owner' }), p('peer', { role: 'owner' })],
    profile_locations: [l('1', 'ready', A), l('2', 'ready', B), l('3', 'unsigned', A), l('4', 'closed', A), l('5', 'me', A, { role: 'owner' }), l('6', 'peer', A, { role: 'owner' })],
    profile_compensation: [{ profile_id: 'ready', employment_start_date: '2026-01-05' }],
    contracts: [{ id: 'c1', profile_id: 'ready', organization_id: 'o1', status: 'signed', signed_at: '2026-01-02T10:00:00Z' }],
    staff_setups: [], staff_studio_archive: [], location_role_permissions: [],
  } })
})

describe('POST …/doors', () => {
  it('turns on the doors at that studio only, and leaves the rest of the link as it was', async () => {
    const res = await go('ready')
    expect(await res.json()).toEqual({ success: true, data: { doors_on: true } })
    expect(syncUnifiUserPolicyForRole).toHaveBeenCalledTimes(1)
    expect(link('1')).toMatchObject({ unifi_door_access: true, unifi_user_id: 'u-new', role: 'staff', position: 'coach', is_default: true })
    expect(link('1').permissions.orders).toBe(true)
    expect(link('2').unifi_door_access).toBe(false)
    expect(h.db.tables.profiles[0].unifi_door_access).toBe(true)
    expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ action: 'profile.doors_on', locationId: A }))
    await go('ready') // a second press asks nothing
    expect(syncUnifiUserPolicyForRole).toHaveBeenCalledTimes(1)
  })
  it('not signed is refused with the reason', async () => {
    const res = await go('unsigned')
    expect(res.status).toBe(409)
    expect((await res.json()).reasons).toEqual(['They have no signed contract.'])
    expect(syncUnifiUserPolicyForRole).not.toHaveBeenCalled()
  })
  it('somebody being set up needs a checked photo, here and at the switch on their profile', async () => {
    h.db.tables.staff_setups = [{ profile_id: 'ready', location_id: A, photo_state: 'waiting' }]
    const res = await go('ready')
    expect(res.status).toBe(409)
    expect((await res.json()).reasons).toEqual(['Their photo has not been checked yet.'])
    const save = (over = {}) => syncStaffAssignments({
      db: h.db, id: 'ready', actorId: 'me', targetBefore: { ...h.db.tables.profiles[0], profile_locations: [link('1')] },
      desired: [{ location_id: A, role: 'staff', is_default: true, unifi_door_access: true, permissions: {} }], desiredIds: new Set([A]),
      existingByLocation: { [A]: { ...link('1'), locations: h.db.tables.locations[0], ...over } },
    })
    expect((await save()).unifiErrors).toEqual(['North: their doors were not turned on. Their photo has not been checked yet.'])
    expect(link('1').unifi_door_access).toBe(false)
    expect(syncUnifiUserPolicyForRole).not.toHaveBeenCalled()
    // Doors that are on already stay on.
    expect((await save({ unifi_door_access: true, unifi_user_id: 'u1' })).unifiErrors).toEqual([])
    h.db.tables.staff_setups[0].photo_state = 'ok'
    expect((await go('ready')).status).toBe(200)
  })
  it('a door system that fails is not saved as on', async () => {
    syncUnifiUserPolicyForRole.mockRejectedValueOnce(new Error('offline'))
    expect((await go('ready')).status).toBe(502)
    expect(link('1').unifi_door_access).toBe(false)
    expect(h.db.tables.profiles[0].unifi_door_access).toBe(false)
  })
  it('a studio with no door system set up is not saved as on', async () => {
    getUnifiConfig.mockResolvedValue({ configured: false })
    expect((await go('ready')).status).toBe(502)
    expect(link('1').unifi_door_access).toBe(false)
    getUnifiConfig.mockResolvedValue({ configured: true })
  })
  it('404 for somebody whose account is closed, 403 for yourself, a peer owner, or a studio you do not own', async () => {
    expect((await go('closed')).status).toBe(404)
    expect((await go('me')).status).toBe(403)
    expect((await go('peer')).status).toBe(403)
    expect((await go('ready', B)).status).toBe(403)
    expect(syncUnifiUserPolicyForRole).not.toHaveBeenCalled()
  })
})
