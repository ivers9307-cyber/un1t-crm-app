// STAFFARCH.1 — the archive and restore routes. Invented names.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../../tests/helpers/fake-db.js'

const h = vi.hoisted(() => ({ user: null, db: null }))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig()), getCurrentUser: vi.fn(async () => h.user) }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => h.db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/audit', () => ({ logAuditEvent: vi.fn(async () => ({})) }))
vi.mock('@/lib/staff-login-access', () => ({ suspendStaffLogin: vi.fn(), restoreStaffLogin: vi.fn() }))
vi.mock('@/lib/staff-write', () => ({ revokeDoorAccessForDeactivation: vi.fn() }))

import { GET, POST as archive } from './archive/route.js'
import { POST as restore } from './restore/route.js'
import { suspendStaffLogin, restoreStaffLogin } from '@/lib/staff-login-access'
import { revokeDoorAccessForDeactivation } from '@/lib/staff-write'
import { logAuditEvent } from '@/lib/audit'

const A = 'a0000000-0000-4000-8000-000000000001'
const B = 'a0000000-0000-4000-8000-000000000002'
const ctx = (id, locationId = A) => ({ params: Promise.resolve({ id, locationId }) })
const req = () => new Request('http://localhost/x', { method: 'POST' })
const SHIFT = { block_id: 'k', block_date: '2027-01-04', start_time: '06:00:00', end_time: '09:00:00', template_name: 'Early', roster_status: 'published' }

let rpc
beforeEach(() => {
  vi.clearAllMocks()
  h.user = { id: 'me', full_name: 'Olive Owner', role: 'owner', isMaster: false, rolesByLocation: { [A]: 'owner', [B]: 'staff' }, locations: [{ id: A }, { id: B }], activeLocation: { id: B } }
  rpc = vi.fn((a) => ({ already_archived: false, last_studio: true, removed_shifts: [SHIFT], cancelled_swaps: 1, dry_run: a.p_dry_run }))
  h.db = createFakeDb({
    tables: {
      locations: [{ id: A, name: 'North' }, { id: B, name: 'South' }],
      profiles: [
        { id: 'p1', full_name: 'Sam Sample', role: 'staff', active: true, deleted_at: null, is_service_account: false },
        { id: 'p2', full_name: 'Peer Owner', role: 'owner', active: true, deleted_at: null, is_service_account: false },
        { id: 'p3', full_name: 'Else Where', role: 'staff', active: true, deleted_at: null, is_service_account: false },
      ],
      profile_locations: [
        { id: 'l1', profile_id: 'p1', location_id: A, role: 'staff', unifi_door_access: true },
        { id: 'l2', profile_id: 'p2', location_id: A, role: 'owner' }, { id: 'l3', profile_id: 'p3', location_id: B, role: 'staff' },
      ],
      staff_studio_archive: [],
    },
    rpc: { archive_staff_at_studio: (a) => rpc(a), restore_staff_at_studio: () => ({ reactivated: true }) },
  })
  revokeDoorAccessForDeactivation.mockResolvedValue(null)
  suspendStaffLogin.mockResolvedValue({ outcome: 'banned', ok: true, warning: null })
  restoreStaffLogin.mockResolvedValue({ outcome: 'restored', ok: true, error: null })
})

describe('archive', () => {
  it('GET lists the shifts and changes nothing', async () => {
    const res = await GET(req(), ctx('p1'))
    expect((await res.json()).data).toEqual({ last_studio: true, shifts: [{ date: '2027-01-04', start_time: '06:00:00', end_time: '09:00:00', name: 'Early' }] })
    expect(rpc.mock.calls.map(([a]) => a.p_dry_run)).toEqual([true])
    expect(revokeDoorAccessForDeactivation).not.toHaveBeenCalled()
  })
  it('POST closes the doors, then archives, then blocks the login at the last studio', async () => {
    const res = await archive(req(), ctx('p1'))
    expect(await res.json()).toEqual({ success: true, data: { last_studio: true, removed_shifts: 1 } })
    expect(rpc.mock.calls.map(([a]) => a.p_dry_run)).toEqual([true, false])
    expect(revokeDoorAccessForDeactivation.mock.invocationCallOrder[0]).toBeLessThan(suspendStaffLogin.mock.invocationCallOrder[0])
    expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ action: 'profile.studio_archived', locationId: A }))
  })
  it('leaves the login alone when they still work somewhere else', async () => {
    rpc.mockImplementation(() => ({ already_archived: false, last_studio: false, removed_shifts: [], cancelled_swaps: 0 }))
    await archive(req(), ctx('p1'))
    expect(suspendStaffLogin).not.toHaveBeenCalled()
  })
  it('a door system that refuses stops everything', async () => {
    revokeDoorAccessForDeactivation.mockResolvedValue({ status: 502, error: 'No door' })
    expect((await archive(req(), ctx('p1'))).status).toBe(502)
    expect(rpc.mock.calls.every(([a]) => a.p_dry_run)).toBe(true)
  })
  it('404 for a stranger to the studio, 403 for a peer owner or a studio they do not own', async () => {
    expect((await archive(req(), ctx('p3'))).status).toBe(404)
    expect((await archive(req(), ctx('p2'))).status).toBe(403)
    expect((await archive(req(), ctx('p3', B))).status).toBe(403)
    expect((await archive(req(), ctx('p1', 'a0000000-0000-4000-8000-000000000009'))).status).toBe(404)
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('restore', () => {
  beforeEach(() => { h.db.tables.staff_studio_archive.push({ profile_id: 'p3', location_id: A, role: 'staff', link: {} }) })
  it('brings them back and lifts the login block', async () => {
    expect(await (await restore(req(), ctx('p3'))).json()).toEqual({ success: true, data: { reactivated: true } })
    expect(restoreStaffLogin).toHaveBeenCalledWith(h.db, 'p3', { transition: true })
  })
  it('says so when they still cannot sign in', async () => {
    restoreStaffLogin.mockResolvedValue({ outcome: 'restore_failed', ok: false, error: 'cannot sign in yet' })
    const res = await restore(req(), ctx('p3'))
    expect(res.status).toBe(502)
    expect((await res.json()).login_restore_failed).toBe(true)
  })
  it('an owner cannot restore somebody who was an owner here', async () => {
    h.db.tables.staff_studio_archive[0].role = 'owner'
    expect((await restore(req(), ctx('p3'))).status).toBe(403)
  })
})
