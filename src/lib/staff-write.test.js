import { describe, it, expect } from 'vitest'
import { buildStaffProfilePatch, computeProfileRole, assertOwnerAssignmentScope, computeDesiredAssignments, sparsifyAssignmentPermissions } from './staff-write.js'
import { hydratePermissions } from '@shared/permissions'

describe('buildStaffProfilePatch', () => {
  it('includes only the profile keys present in the body', () => {
    const patch = buildStaffProfilePatch({ full_name: 'Ada', active: true, irrelevant: 'x' })
    expect(patch).toEqual({ full_name: 'Ada', active: true })
  })
  it('includes all nine recognised keys when present, preserving null/false', () => {
    const body = {
      full_name: 'A', permissions: {}, active: false, employment_type: 'contractor',
      annual_salary: null, hourly_rate: 12, contracted_hours_per_week: 40,
      annual_leave_entitlement: 20, overtime_rate: null,
    }
    expect(buildStaffProfilePatch(body)).toEqual(body)
  })
  it('is empty for a body with no recognised keys', () => {
    expect(buildStaffProfilePatch({ is_master: true, assignments: [] })).toEqual({})
  })
})

describe('computeProfileRole', () => {
  it('returns master when isMaster is true regardless of assignments', () => {
    expect(computeProfileRole({ isMaster: true, assignmentRoles: ['staff'], fallbackRole: 'staff' })).toBe('master')
  })
  it('returns the highest-precedence assignment role', () => {
    expect(computeProfileRole({ isMaster: false, assignmentRoles: ['staff', 'owner', 'manager'], fallbackRole: 'staff' })).toBe('owner')
    expect(computeProfileRole({ isMaster: false, assignmentRoles: ['staff', 'head_coach'], fallbackRole: 'staff' })).toBe('head_coach')
  })
  it('falls back when there are no assignments', () => {
    expect(computeProfileRole({ isMaster: false, assignmentRoles: [], fallbackRole: 'manager' })).toBe('manager')
    expect(computeProfileRole({ isMaster: false, assignmentRoles: [], fallbackRole: null })).toBe('staff')
  })
})

describe('assertOwnerAssignmentScope', () => {
  const ownerLocs = ['loc-1', 'loc-2']

  it('master bypasses owner-overlap but still rejects an invalid role', () => {
    expect(assertOwnerAssignmentScope({ isMaster: true, callerOwnerLocationIds: [], targetLocationIds: ['x'], assignments: [{ location_id: 'x', role: 'staff' }] })).toBeNull()
    const bad = assertOwnerAssignmentScope({ isMaster: true, callerOwnerLocationIds: [], targetLocationIds: ['x'], assignments: [{ location_id: 'x', role: 'master' }] })
    expect(bad?.status).toBe(403)
  })

  it('owner with no location overlap is rejected', () => {
    const r = assertOwnerAssignmentScope({ isMaster: false, callerOwnerLocationIds: ownerLocs, targetLocationIds: ['loc-9'], assignments: undefined })
    expect(r?.status).toBe(403)
    expect(r.error).toMatch(/owner/i)
  })

  it('owner with overlap and no assignments passes', () => {
    expect(assertOwnerAssignmentScope({ isMaster: false, callerOwnerLocationIds: ownerLocs, targetLocationIds: ['loc-1'], assignments: undefined })).toBeNull()
  })

  it('owner cannot assign at a non-owned location', () => {
    const r = assertOwnerAssignmentScope({ isMaster: false, callerOwnerLocationIds: ownerLocs, targetLocationIds: ['loc-1'], assignments: [{ location_id: 'loc-9', role: 'staff' }] })
    expect(r?.status).toBe(403)
    expect(r.error).toMatch(/where you are an owner/i)
  })

  it('owner cannot grant a role outside OWNER_ASSIGNABLE_ROLES', () => {
    const r = assertOwnerAssignmentScope({ isMaster: false, callerOwnerLocationIds: ownerLocs, targetLocationIds: ['loc-1'], assignments: [{ location_id: 'loc-1', role: 'master' }] })
    expect(r?.status).toBe(403)
  })

  it('owner assigning a valid role at an owned location passes', () => {
    expect(assertOwnerAssignmentScope({ isMaster: false, callerOwnerLocationIds: ownerLocs, targetLocationIds: ['loc-1'], assignments: [{ location_id: 'loc-1', role: 'manager' }] })).toBeNull()
  })
})

describe('computeDesiredAssignments', () => {
  const existing = [
    { location_id: 'loc-1', role: 'staff', is_default: true, unifi_door_access: false, permissions: { x: 1 } },
    { location_id: 'loc-2', role: 'manager', is_default: false, unifi_door_access: true, permissions: { y: 2 } },
  ]

  it('master: desired is exactly the body assignments', () => {
    const out = computeDesiredAssignments({ isMaster: true, callerOwnerLocationIds: [], assignments: [{ location_id: 'loc-1', role: 'owner', is_default: true }], existingLinks: existing })
    expect(out).toEqual([{ location_id: 'loc-1', role: 'owner', is_default: true }])
  })

  it('owner: keeps body rows at owned locations, preserves non-owned existing rows verbatim (incl. permissions)', () => {
    const out = computeDesiredAssignments({
      isMaster: false, callerOwnerLocationIds: ['loc-1'],
      assignments: [{ location_id: 'loc-1', role: 'head_coach', is_default: true }],
      existingLinks: existing,
    })
    expect(out).toContainEqual({ location_id: 'loc-1', role: 'head_coach', is_default: true })
    expect(out).toContainEqual({ location_id: 'loc-2', role: 'manager', is_default: false, unifi_door_access: true, permissions: { y: 2 } })
  })

  it('promotes the first row to default when none is marked', () => {
    const out = computeDesiredAssignments({ isMaster: true, callerOwnerLocationIds: [], assignments: [{ location_id: 'a', role: 'staff' }, { location_id: 'b', role: 'staff' }], existingLinks: [] })
    expect(out[0].is_default).toBe(true)
    expect(out[1].is_default).toBeFalsy()
  })

  it('keeps exactly one default when several are marked', () => {
    const out = computeDesiredAssignments({ isMaster: true, callerOwnerLocationIds: [], assignments: [{ location_id: 'a', role: 'staff', is_default: true }, { location_id: 'b', role: 'staff', is_default: true }], existingLinks: [] })
    expect(out.filter(a => a.is_default)).toHaveLength(1)
    expect(out[0].is_default).toBe(true)
  })

  it('preserves a non-owned existing row with an empty permissions object when it had none', () => {
    const out = computeDesiredAssignments({ isMaster: false, callerOwnerLocationIds: ['loc-1'], assignments: [], existingLinks: [{ location_id: 'loc-2', role: 'staff', is_default: true, unifi_door_access: false, permissions: null }] })
    expect(out).toContainEqual({ location_id: 'loc-2', role: 'staff', is_default: true, unifi_door_access: false, permissions: {} })
  })
})

import { applyStaffProfileWrite } from './staff-write.js'
import { vi, beforeEach } from 'vitest'

// Mock the compensation helpers so we can assert the dual-write.
vi.mock('@/lib/profile-compensation', () => ({
  splitCompFromProfilePatch: vi.fn((p) => ({ compFields: p })),
  upsertCompensationForProfile: vi.fn(async () => ({ ok: true })),
  getCompensationForProfile: vi.fn(async () => ({ employment_start_date: null, employment_end_date: null })),
}))
vi.mock('@/lib/time-off-leave', () => ({
  recalcAllowancesForYears: vi.fn(async () => ({ updated: [], error: null })),
}))
import { splitCompFromProfilePatch, upsertCompensationForProfile, getCompensationForProfile } from '@/lib/profile-compensation'
import { recalcAllowancesForYears } from '@/lib/time-off-leave'

function mockDb({ updateError = null } = {}) {
  const eq = vi.fn(async () => ({ error: updateError }))
  const update = vi.fn(() => ({ eq }))
  return { update, from: vi.fn(() => ({ update })) }
}

describe('applyStaffProfileWrite', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    splitCompFromProfilePatch.mockImplementation((p) => ({ compFields: p }))
    upsertCompensationForProfile.mockResolvedValue({ ok: true })
  })

  it('updates profiles with the patch when body has profile fields', async () => {
    const db = mockDb()
    const res = await applyStaffProfileWrite({ db, id: 'p1', body: { full_name: 'Ada' }, actorId: 'u1' })
    expect(db.from).toHaveBeenCalledWith('profiles')
    expect(db.update).toHaveBeenCalledWith({ full_name: 'Ada' })
    // ACTIVEUSER.1 — `profileWritten` is additive: did the profiles UPDATE land?
    expect(res).toEqual({ ok: true, profileWritten: true })
  })

  it('does not touch profiles when the body has no profile fields', async () => {
    const db = mockDb()
    await applyStaffProfileWrite({ db, id: 'p1', body: { assignments: [] }, actorId: 'u1' })
    expect(db.update).not.toHaveBeenCalled()
  })

  it('returns ok:false with the db error message on a profiles update failure', async () => {
    const db = mockDb({ updateError: { message: 'boom' } })
    const res = await applyStaffProfileWrite({ db, id: 'p1', body: { full_name: 'X' }, actorId: 'u1' })
    expect(res).toEqual({ ok: false, error: 'boom', profileWritten: false })
  })

  it('upserts compensation with only the defined comp fields', async () => {
    const db = mockDb()
    await applyStaffProfileWrite({ db, id: 'p1', body: { hourly_rate: 12, annual_salary: undefined }, actorId: 'u1' })
    expect(upsertCompensationForProfile).toHaveBeenCalledWith(db, 'p1', { hourly_rate: 12 }, { actorId: 'u1' })
  })

  it('skips the comp upsert when no comp fields are present', async () => {
    const db = mockDb()
    await applyStaffProfileWrite({ db, id: 'p1', body: { full_name: 'Ada' }, actorId: 'u1' })
    expect(upsertCompensationForProfile).not.toHaveBeenCalled()
  })

  it('returns ok:false with a compensation-prefixed error when the upsert fails', async () => {
    upsertCompensationForProfile.mockResolvedValue({ ok: false, error: 'locked' })
    const db = mockDb()
    const res = await applyStaffProfileWrite({ db, id: 'p1', body: { hourly_rate: 9 }, actorId: 'u1' })
    // ACTIVEUSER.1 — hourly_rate is ALSO a profiles patch key (the SECURITY.1
    // dual-write), so the profiles update landed before the upsert failed.
    expect(res).toEqual({ ok: false, error: 'compensation: locked', profileWritten: true })
  })

  // ACTIVEUSER.1 (review S5) — the comp upsert runs AFTER the profiles write, so
  // "failed" must not hide that `active` already flipped: the route still owes
  // the login a ban/unban for a flip that landed.
  it('a comp failure AFTER a landed profiles write reports profileWritten:true', async () => {
    upsertCompensationForProfile.mockResolvedValue({ ok: false, error: 'locked' })
    const db = mockDb()
    const res = await applyStaffProfileWrite({ db, id: 'p1', body: { active: true, hourly_rate: 9 }, actorId: 'u1' })
    expect(res).toEqual({ ok: false, error: 'compensation: locked', profileWritten: true })
  })

  it('extraPatch rides the SAME profiles update (the deactivating transition clears the legacy door flag)', async () => {
    const db = mockDb()
    await applyStaffProfileWrite({ db, id: 'p1', body: { active: false }, actorId: 'u1', extraPatch: { unifi_door_access: false } })
    expect(db.update).toHaveBeenCalledTimes(1)
    expect(db.update).toHaveBeenCalledWith({ active: false, unifi_door_access: false })
  })

  it('reports profileWritten:false when there was nothing to write', async () => {
    const db = mockDb()
    expect(await applyStaffProfileWrite({ db, id: 'p1', body: { assignments: [] }, actorId: 'u1' })).toEqual({ ok: true, profileWritten: false })
  })
})

describe('staff-write — characterization completeness (C2b.1 review)', () => {
  it('buildStaffProfilePatch skips a known key whose value is explicitly undefined', () => {
    expect(buildStaffProfilePatch({ full_name: undefined, active: true })).toEqual({ active: true })
  })
  it('assertOwnerAssignmentScope returns null for master with no assignments', () => {
    expect(assertOwnerAssignmentScope({ isMaster: true, callerOwnerLocationIds: [], targetLocationIds: ['x'], assignments: undefined })).toBeNull()
  })
  it('computeDesiredAssignments (owner) silently drops a body row at a non-owned location', () => {
    const out = computeDesiredAssignments({
      isMaster: false,
      callerOwnerLocationIds: ['loc-1'],
      assignments: [{ location_id: 'loc-9', role: 'staff', is_default: true }],
      existingLinks: [],
    })
    expect(out.find(a => a.location_id === 'loc-9')).toBeUndefined()
  })
})

describe('applyStaffProfileWrite — LEAVEPRORATA.1 dates', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    splitCompFromProfilePatch.mockImplementation((p) => ({ compFields: p }))
    upsertCompensationForProfile.mockResolvedValue({ ok: true })
    getCompensationForProfile.mockResolvedValue({ employment_start_date: null, employment_end_date: null })
    recalcAllowancesForYears.mockResolvedValue({ updated: [2026], error: null })
  })

  it('a changed start date saves it and recalculates the years it touches', async () => {
    const res = await applyStaffProfileWrite({ db: mockDb(), id: 'p1', body: { employment_start_date: '2025-11-03' }, actorId: 'u1' })
    expect(res.ok).toBe(true)
    expect(upsertCompensationForProfile).toHaveBeenCalledWith(expect.anything(), 'p1', { employment_start_date: '2025-11-03' }, { actorId: 'u1' })
    const years = recalcAllowancesForYears.mock.calls[0][2]
    expect(years).toContain(2025)
  })

  it('unchanged dates recalculate nothing', async () => {
    getCompensationForProfile.mockResolvedValue({ employment_start_date: '2026-09-01', employment_end_date: null })
    await applyStaffProfileWrite({ db: mockDb(), id: 'p1', body: { employment_start_date: '2026-09-01', employment_end_date: null }, actorId: 'u1' })
    expect(recalcAllowancesForYears).not.toHaveBeenCalled()
  })

  it('a body with no dates never reads or recalculates', async () => {
    await applyStaffProfileWrite({ db: mockDb(), id: 'p1', body: { hourly_rate: 12 }, actorId: 'u1' })
    expect(getCompensationForProfile).not.toHaveBeenCalled()
    expect(recalcAllowancesForYears).not.toHaveBeenCalled()
  })

  it('an end before the start says so in words', async () => {
    upsertCompensationForProfile.mockResolvedValue({ ok: false, error: 'new row violates check constraint "profile_compensation_employment_dates_order"' })
    const res = await applyStaffProfileWrite({ db: mockDb(), id: 'p1', body: { employment_end_date: '2020-01-01' }, actorId: 'u1' })
    expect(res).toMatchObject({ ok: false, error: 'The last day must be on or after the start date' })
    expect(recalcAllowancesForYears).not.toHaveBeenCalled()
  })

  it('a failed recalc is reported, not hidden', async () => {
    recalcAllowancesForYears.mockResolvedValue({ updated: [], error: { message: 'down' } })
    const res = await applyStaffProfileWrite({ db: mockDb(), id: 'p1', body: { employment_end_date: '2026-12-14' }, actorId: 'u1' })
    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/could not be recalculated/)
  })
})

describe('applyStaffProfileWrite — ordering guarantee (C2b.2a review)', () => {
  it('does NOT attempt the comp upsert when the profiles update fails (early return)', async () => {
    vi.clearAllMocks() // this describe has no beforeEach; start from a clean call count
    upsertCompensationForProfile.mockResolvedValue({ ok: true })
    const eq = vi.fn(async () => ({ error: { message: 'boom' } }))
    const update = vi.fn(() => ({ eq }))
    const db = { update, from: vi.fn(() => ({ update })) }
    const res = await applyStaffProfileWrite({ db, id: 'p1', body: { full_name: 'X', hourly_rate: 9 }, actorId: 'u1' })
    expect(res).toEqual({ ok: false, error: 'boom', profileWritten: false })
    expect(upsertCompensationForProfile).not.toHaveBeenCalled()
  })
})

import { buildAssignmentRow } from './staff-write.js'
import { assignmentSchema } from './schemas.js'

describe('buildAssignmentRow', () => {
  const base = { location_id: 'loc-1', role: 'staff', is_default: 1, permissions: { x: 1 } }
  const common = { id: 'p1', wantsDoor: true, unifiUserId: 'u9', syncedAt: '2026-01-01T00:00:00.000Z' }

  it('builds the base row with no optional keys present', () => {
    const row = buildAssignmentRow({ ...common, assignment: base })
    expect(row).toEqual({
      profile_id: 'p1',
      location_id: 'loc-1',
      role: 'staff',
      is_default: true, // coerced from 1
      unifi_door_access: true,
      unifi_synced_at: '2026-01-01T00:00:00.000Z',
      unifi_user_id: 'u9',
      permissions: { x: 1 },
    })
    expect('unifi_door_ids' in row).toBe(false)
    expect('ac_device_ids' in row).toBe(false)
  })

  it('permissions defaults to {} when null/absent', () => {
    expect(buildAssignmentRow({ ...common, assignment: { ...base, permissions: null } }).permissions).toEqual({})
    const { permissions: _permissions, ...noPerm } = base
    expect(buildAssignmentRow({ ...common, assignment: noPerm }).permissions).toEqual({})
  })

  it('is_default coerces to a real boolean', () => {
    expect(buildAssignmentRow({ ...common, assignment: { ...base, is_default: 0 } }).is_default).toBe(false)
    expect(buildAssignmentRow({ ...common, assignment: { ...base, is_default: undefined } }).is_default).toBe(false)
  })

  // Zod's z.object strips unknown keys, so a key missing from
  // assignmentSchema silently vanishes between validateBody and
  // buildAssignmentRow — and omit-means-unchanged then makes the save a
  // no-op. This run-through-the-schema test catches that class.
  it('unifi_door_ids survives assignmentSchema validation into the row', () => {
    const valid = {
      location_id: 'a0000000-0000-0000-0000-000000000001',
      role: 'staff',
      is_default: true,
    }
    const set = assignmentSchema.parse({ ...valid, unifi_door_ids: ['d1'] })
    expect(buildAssignmentRow({ ...common, assignment: set }).unifi_door_ids).toEqual(['d1'])
    const clear = assignmentSchema.parse({ ...valid, unifi_door_ids: null })
    expect(buildAssignmentRow({ ...common, assignment: clear }).unifi_door_ids).toBeNull()
    const omit = assignmentSchema.parse(valid)
    expect('unifi_door_ids' in buildAssignmentRow({ ...common, assignment: omit })).toBe(false)
  })

  // Same Zod-strip class as above, but for the two DOOR-ACCESS keys —
  // and these are the physical-security ones, so they get their own
  // pins. NOTE both are consumed differently from unifi_door_ids:
  // buildAssignmentRow does NOT read them off the assignment, the route
  // derives them (staff-write.js ~269 / ~286-288) and injects them as
  // the `wantsDoor` / `unifiUserId` params. So these tests reproduce the
  // route's derivation against a SCHEMA-PARSED assignment — if the key
  // were ever dropped from assignmentSchema, parse() strips it and the
  // derivation silently changes.
  it('unifi_door_access survives assignmentSchema validation into wantsDoor', () => {
    const valid = {
      location_id: 'a0000000-0000-0000-0000-000000000001',
      role: 'staff',
      is_default: true,
    }
    // Plain boolean, NOT the null/omit tri-state the other keys use.
    const on = assignmentSchema.parse({ ...valid, unifi_door_access: true })
    expect(on.unifi_door_access).toBe(true)
    const off = assignmentSchema.parse({ ...valid, unifi_door_access: false })
    expect(off.unifi_door_access).toBe(false)

    // The route's derivation. If the schema stripped the key, `on` would
    // parse to {} for this field and wantsDoor would go FALSE — silently
    // revoking door access for every staff member on every save, with a
    // green suite. That is what this asserts against.
    const wantsDoor = (a) => !!a.unifi_door_access
    expect(wantsDoor(on)).toBe(true)
    expect(wantsDoor(off)).toBe(false)
    expect(buildAssignmentRow({ ...common, wantsDoor: wantsDoor(on), assignment: on }).unifi_door_access).toBe(true)
    expect(buildAssignmentRow({ ...common, wantsDoor: wantsDoor(off), assignment: off }).unifi_door_access).toBe(false)

    // Omitted stays omitted, so wantsDoor is false — that is the route's
    // real behaviour (a payload with no door key does not grant access).
    const omit = assignmentSchema.parse(valid)
    expect('unifi_door_access' in omit).toBe(false)
    expect(wantsDoor(omit)).toBe(false)
  })

  it('unifi_user_id survives assignmentSchema validation with its tri-state intact', () => {
    const valid = {
      location_id: 'a0000000-0000-0000-0000-000000000001',
      role: 'staff',
      is_default: true,
    }
    // The route branches on hasOwnProperty, so string / null / OMITTED
    // must stay distinguishable after a parse: a stripped key would
    // collapse "clear the link" and "operator picked this user" into
    // "leave it alone", and door grants/revocations would target a stale
    // UniFi account.
    const set = assignmentSchema.parse({ ...valid, unifi_user_id: 'unifi-user-1' })
    expect(Object.prototype.hasOwnProperty.call(set, 'unifi_user_id')).toBe(true)
    expect(set.unifi_user_id).toBe('unifi-user-1')

    const clear = assignmentSchema.parse({ ...valid, unifi_user_id: null })
    expect(Object.prototype.hasOwnProperty.call(clear, 'unifi_user_id')).toBe(true)
    expect(clear.unifi_user_id).toBeNull()

    const omit = assignmentSchema.parse(valid)
    expect(Object.prototype.hasOwnProperty.call(omit, 'unifi_user_id')).toBe(false)

    // The route's derivation (staff-write.js ~286-288): an explicit key
    // overrides the existing link, an omitted one preserves it.
    const resolve = (a, existingId) =>
      Object.prototype.hasOwnProperty.call(a, 'unifi_user_id') ? (a.unifi_user_id || null) : existingId
    expect(resolve(set, 'old-id')).toBe('unifi-user-1')
    expect(resolve(clear, 'old-id')).toBeNull()
    expect(resolve(omit, 'old-id')).toBe('old-id')
  })

  it('unifi_door_ids: null→null, array→array, []→[], omit→absent', () => {
    expect(buildAssignmentRow({ ...common, assignment: { ...base, unifi_door_ids: null } }).unifi_door_ids).toBeNull()
    expect(buildAssignmentRow({ ...common, assignment: { ...base, unifi_door_ids: ['d1'] } }).unifi_door_ids).toEqual(['d1'])
    expect(buildAssignmentRow({ ...common, assignment: { ...base, unifi_door_ids: [] } }).unifi_door_ids).toEqual([])
    expect('unifi_door_ids' in buildAssignmentRow({ ...common, assignment: base })).toBe(false)
  })

  it('ac_device_ids: null→null, array→array, []→[], omit→absent', () => {
    expect(buildAssignmentRow({ ...common, assignment: { ...base, ac_device_ids: null } }).ac_device_ids).toBeNull()
    expect(buildAssignmentRow({ ...common, assignment: { ...base, ac_device_ids: ['a1'] } }).ac_device_ids).toEqual(['a1'])
    expect(buildAssignmentRow({ ...common, assignment: { ...base, ac_device_ids: [] } }).ac_device_ids).toEqual([])
    expect('ac_device_ids' in buildAssignmentRow({ ...common, assignment: base })).toBe(false)
  })

  it('geofence_exempt: true → true, non-true coerces to false (GEO-ATT, mig 463)', () => {
    expect(buildAssignmentRow({ ...common, assignment: { ...base, geofence_exempt: true } }).geofence_exempt).toBe(true)
    expect(buildAssignmentRow({ ...common, assignment: { ...base, geofence_exempt: false } }).geofence_exempt).toBe(false)
    expect(buildAssignmentRow({ ...common, assignment: { ...base, geofence_exempt: 'yes' } }).geofence_exempt).toBe(false)
  })

  it('geofence_exempt: omitting the key leaves it absent from the row patch', () => {
    expect('geofence_exempt' in buildAssignmentRow({ ...common, assignment: base })).toBe(false)
  })
})

import { applyDoorAccessChange } from './staff-write.js'
import { revokeDoorAccessForDeactivation, syncStaffAssignments } from './staff-write.js'

vi.mock('@/lib/unifi-access', () => {
  class UnifiError extends Error {}
  const getLocationUnifiConfig = vi.fn()
  return {
    UnifiError,
    getLocationUnifiConfig,
    // INTEG-A2 dual-read wrapper — in tests it just runs the pure
    // legacy derivation, so the existing mockReturnValue calls on
    // getLocationUnifiConfig keep driving every scenario.
    getUnifiConfig: vi.fn(async (_db, location) => getLocationUnifiConfig(location)),
    findOrCreateUnifiUser: vi.fn(),
    syncUnifiUserPolicyForRole: vi.fn(),
    revokeUnifiUserPolicies: vi.fn(),
  }
})
import * as unifi from '@/lib/unifi-access'

describe('applyDoorAccessChange', () => {
  const location = { name: 'Hatch' }
  beforeEach(() => {
    vi.clearAllMocks()
    unifi.getLocationUnifiConfig.mockReturnValue({ configured: true })
    unifi.findOrCreateUnifiUser.mockResolvedValue('new-user')
    unifi.syncUnifiUserPolicyForRole.mockResolvedValue(undefined)
    unifi.revokeUnifiUserPolicies.mockResolvedValue(undefined)
  })

  it('disable + configured + existing id → revokes + returns the existing id', async () => {
    const out = await applyDoorAccessChange({ profile: {}, location, enable: false, role: 'staff', existingUnifiUserId: 'u1' })
    expect(unifi.revokeUnifiUserPolicies).toHaveBeenCalledWith({ configured: true }, 'u1')
    expect(out).toBe('u1')
  })

  it('disable + not configured → no revoke, returns existing||null', async () => {
    unifi.getLocationUnifiConfig.mockReturnValue({ configured: false })
    expect(await applyDoorAccessChange({ profile: {}, location, enable: false, role: 'staff', existingUnifiUserId: 'u1' })).toBe('u1')
    expect(await applyDoorAccessChange({ profile: {}, location, enable: false, role: 'staff', existingUnifiUserId: null })).toBeNull()
    expect(unifi.revokeUnifiUserPolicies).not.toHaveBeenCalled()
  })

  it('enable + not configured → throws UnifiError', async () => {
    unifi.getLocationUnifiConfig.mockReturnValue({ configured: false })
    await expect(applyDoorAccessChange({ profile: {}, location, enable: true, role: 'staff', existingUnifiUserId: null }))
      .rejects.toBeInstanceOf(unifi.UnifiError)
  })

  it('enable + configured + existing id → syncs policy, returns existing id (no find-or-create)', async () => {
    const out = await applyDoorAccessChange({ profile: {}, location, enable: true, role: 'manager', existingUnifiUserId: 'u1' })
    expect(unifi.findOrCreateUnifiUser).not.toHaveBeenCalled()
    expect(unifi.syncUnifiUserPolicyForRole).toHaveBeenCalledWith({ configured: true }, 'u1', 'manager')
    expect(out).toBe('u1')
  })

  it('enable + configured + no id + not skipping → find-or-create then sync, returns new id', async () => {
    const out = await applyDoorAccessChange({ profile: { id: 'p' }, location, enable: true, role: 'staff', existingUnifiUserId: null })
    expect(unifi.findOrCreateUnifiUser).toHaveBeenCalledWith({ configured: true }, { id: 'p' })
    expect(unifi.syncUnifiUserPolicyForRole).toHaveBeenCalledWith({ configured: true }, 'new-user', 'staff')
    expect(out).toBe('new-user')
  })

  it('enable + configured + no id + skipFindOrCreate → throws (no user id available)', async () => {
    await expect(applyDoorAccessChange({ profile: {}, location, enable: true, role: 'staff', existingUnifiUserId: null, skipFindOrCreate: true }))
      .rejects.toBeInstanceOf(unifi.UnifiError)
    expect(unifi.findOrCreateUnifiUser).not.toHaveBeenCalled()
  })
})

// A db mock for profile_locations delete/update/insert. Records calls.
function syncDb(archived = null) {
  const calls = { deletes: [], updates: [], inserts: [], archived: [] }
  return {
    calls,
    from(table) {
      if (table === 'locations') return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'loc', name: 'Studio' }, error: null }) }) }) }
      return {
        delete: () => ({ eq: (k1, v1) => ({ eq: (k2, v2) => { calls.deletes.push([v1, v2]); return Promise.resolve({ error: null }) } }) }),
        update: (row) => ({ eq: (k1, v1) => ({ eq: (k2, v2) => { calls.updates.push({ row, where: [v1, v2] }); return Promise.resolve({ error: null }) } }) }),
        insert: (row) => { calls.inserts.push(row); return Promise.resolve({ error: null }) },
        select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: archived, error: null }) }) }) }),
        upsert: (row) => { calls.archived.push(row); return Promise.resolve({ error: null }) },
      }
    },
  }
}

describe('syncStaffAssignments', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    unifi.getLocationUnifiConfig.mockReturnValue({ configured: true })
    unifi.revokeUnifiUserPolicies.mockResolvedValue(undefined)
    unifi.syncUnifiUserPolicyForRole.mockResolvedValue(undefined)
    unifi.findOrCreateUnifiUser.mockResolvedValue('new-user')
  })

  it('deletes an existing row not in the desired set (with revoke when door+user+configured)', async () => {
    const db = syncDb()
    const targetBefore = { id: 'p1', profile_locations: [
      { location_id: 'gone', unifi_door_access: true, unifi_user_id: 'u9', locations: { name: 'Old' } },
    ] }
    const res = await syncStaffAssignments({
      db, id: 'p1', targetBefore,
      desired: [], desiredIds: new Set(), existingByLocation: {},
    })
    expect(unifi.revokeUnifiUserPolicies).toHaveBeenCalledWith({ configured: true }, 'u9')
    expect(db.calls.deletes).toEqual([['p1', 'gone']])
    // STAFFARCH.1 — they show on the Archived tab.
    expect(db.calls.archived).toEqual([expect.objectContaining({ profile_id: 'p1', location_id: 'gone', link: expect.objectContaining({ unifi_door_access: false }) })])
    expect(res.unifiErrors).toEqual([])
  })

  it('a door system that is down never keeps them at the studio: the archive says the doors may be on', async () => {
    unifi.revokeUnifiUserPolicies.mockRejectedValue(new Error('offline'))
    const db = syncDb()
    const res = await syncStaffAssignments({
      db, id: 'p1', desired: [], desiredIds: new Set(), existingByLocation: {},
      targetBefore: { id: 'p1', profile_locations: [{ location_id: 'gone', unifi_door_access: true, unifi_user_id: 'u9', locations: { name: 'Old' } }] },
    })
    expect(db.calls.deletes).toEqual([['p1', 'gone']])
    expect(db.calls.archived[0].link).toMatchObject({ unifi_door_access: true, unifi_user_id: 'u9' })
    expect(res.unifiErrors[0]).toContain('Archived tab')
  })

  it('added back with doors on keeps the UniFi user whose doors never went off', async () => {
    const db = syncDb({ link: { unifi_door_access: true, unifi_user_id: 'u9' } })
    const res = await syncStaffAssignments({
      db, id: 'p1', targetBefore: { id: 'p1', profile_locations: [] }, existingByLocation: {},
      desired: [{ location_id: 'back', role: 'staff', unifi_door_access: true }], desiredIds: new Set(['back']),
    })
    expect(db.calls.inserts[0]).toMatchObject({ unifi_door_access: true, unifi_user_id: 'u9' })
    expect(res.unifiErrors).toEqual([])
  })

  it('added back with a different UniFi user: the old doors go first, and if they cannot, nothing is added', async () => {
    const run = (db) => syncStaffAssignments({
      db, id: 'p1', targetBefore: { id: 'p1', profile_locations: [] }, existingByLocation: {},
      desired: [{ location_id: 'back', role: 'staff', unifi_door_access: true, unifi_user_id: 'new' }], desiredIds: new Set(['back']),
    })
    const old = { link: { unifi_door_access: true, unifi_user_id: 'u9' }, locations: { name: 'Back' } }
    const ok = syncDb(old)
    await run(ok)
    expect(unifi.revokeUnifiUserPolicies).toHaveBeenCalledWith({ configured: true }, 'u9')
    expect(ok.calls.inserts[0]).toMatchObject({ unifi_user_id: 'new' })
    unifi.revokeUnifiUserPolicies.mockRejectedValue(new Error('offline'))
    const down = syncDb(old)
    expect((await run(down)).unifiErrors[0]).toContain('not added back')
    expect(down.calls.inserts).toEqual([])
  })

  it('and when that could not be saved either, access still goes and the message points to UniFi', async () => {
    unifi.revokeUnifiUserPolicies.mockRejectedValue(new Error('offline'))
    const db = syncDb()
    const from = db.from
    db.from = (t) => ({ ...from(t), upsert: async () => ({ error: { message: 'down' } }) })
    const res = await syncStaffAssignments({
      db, id: 'p1', desired: [], desiredIds: new Set(), existingByLocation: {},
      targetBefore: { id: 'p1', profile_locations: [{ location_id: 'gone', unifi_door_access: true, unifi_user_id: 'u9', locations: { name: 'Old' } }] },
    })
    expect(db.calls.deletes).toEqual([['p1', 'gone']])
    expect(res.unifiErrors[0]).toMatch(/^Old: .*in UniFi/)
  })

  it('someone added back while their old doors are still on is shown with them on', async () => {
    const db = syncDb({ link: { unifi_door_access: true, unifi_user_id: 'u9' } })
    const res = await syncStaffAssignments({
      db, id: 'p1', targetBefore: { id: 'p1', profile_locations: [] }, existingByLocation: {},
      desired: [{ location_id: 'back', role: 'staff', unifi_door_access: false }], desiredIds: new Set(['back']),
    })
    expect(db.calls.inserts[0]).toMatchObject({ unifi_door_access: true, unifi_user_id: 'u9' })
    expect(res.unifiErrors).toHaveLength(1)
  })

  it('does NOT revoke when the deleted row had no door access', async () => {
    const db = syncDb()
    const targetBefore = { id: 'p1', profile_locations: [
      { location_id: 'gone', unifi_door_access: false, unifi_user_id: 'u9', locations: { name: 'Old' } },
    ] }
    await syncStaffAssignments({ db, id: 'p1', targetBefore, desired: [], desiredIds: new Set(), existingByLocation: {} })
    expect(unifi.revokeUnifiUserPolicies).not.toHaveBeenCalled()
    expect(db.calls.deletes).toEqual([['p1', 'gone']])
  })

  it('inserts a brand-new desired row and runs the door sync', async () => {
    const db = syncDb()
    const desired = [{ location_id: 'loc-1', role: 'staff', is_default: true, unifi_door_access: true }]
    const existing = { 'loc-1': { unifi_user_id: null, locations: { name: 'Hatch' } } }
    await syncStaffAssignments({
      db, id: 'p1', targetBefore: { id: 'p1', profile_locations: [] },
      desired, desiredIds: new Set(['loc-1']),
      existingByLocation: existing,
    })
    // existing row present → it's an UPDATE (existingByLocation has loc-1)
    expect(db.calls.updates).toHaveLength(1)
    expect(db.calls.updates[0].where).toEqual(['p1', 'loc-1'])
    expect(unifi.syncUnifiUserPolicyForRole).toHaveBeenCalled()
  })

  it('inserts when there is no existing row for the location', async () => {
    const db = syncDb()
    const desired = [{ location_id: 'loc-new', role: 'staff', is_default: true, unifi_door_access: false }]
    await syncStaffAssignments({
      db, id: 'p1', targetBefore: { id: 'p1', profile_locations: [] },
      desired, desiredIds: new Set(['loc-new']), existingByLocation: {},
    })
    expect(db.calls.inserts).toHaveLength(1)
    expect(db.calls.inserts[0].location_id).toBe('loc-new')
  })

  it('aggregates a UniFi sync error and STILL writes the row (door toggle not applied, role still saved)', async () => {
    const db = syncDb()
    unifi.syncUnifiUserPolicyForRole.mockRejectedValue(new unifi.UnifiError('door offline'))
    const desired = [{ location_id: 'loc-1', role: 'manager', is_default: true, unifi_door_access: true }]
    const existing = { 'loc-1': { unifi_user_id: 'u1', locations: { name: 'Hatch' } } }
    const res = await syncStaffAssignments({
      db, id: 'p1', targetBefore: { id: 'p1', profile_locations: [] },
      desired, desiredIds: new Set(['loc-1']), existingByLocation: existing,
    })
    expect(res.unifiErrors.length).toBe(1)
    expect(res.unifiErrors[0]).toMatch(/door offline/)
    expect(db.calls.updates).toHaveLength(1) // row still written
  })
})

describe('syncStaffAssignments — door-access safety paths (C2b.2b-ii review)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    unifi.getLocationUnifiConfig.mockReturnValue({ configured: true })
    unifi.revokeUnifiUserPolicies.mockResolvedValue(undefined)
  })

  // ONBOARD.1 — a failed settings read answers "not configured" too.
  it('removal with no readable door settings: access goes, and the doors are recorded and reported as maybe on', async () => {
    const db = syncDb()
    unifi.getLocationUnifiConfig.mockReturnValue({ configured: false })
    const targetBefore = { id: 'p1', profile_locations: [
      { location_id: 'gone', unifi_door_access: true, unifi_user_id: 'u9', locations: { name: 'Old' } },
    ] }
    const res = await syncStaffAssignments({ db, id: 'p1', targetBefore, desired: [], desiredIds: new Set(), existingByLocation: {} })
    expect(db.calls.deletes).toEqual([['p1', 'gone']])
    expect(db.calls.archived[0].link.unifi_door_access).toBe(true)
    expect(res.unifiErrors[0]).toMatch(/doors may still be on/)
  })

  it('deactivating stops when the door settings could not be read, and goes on when the studio has none', async () => {
    unifi.getLocationUnifiConfig.mockReturnValue({ configured: false })
    const links = [{ unifi_door_access: true, unifi_user_id: 'u1', locations: { id: 'loc-1', name: 'Alpha' } }]
    const registry = (answer) => { const q = { select: () => q, eq: () => q, in: async () => answer }; return { from: () => q } }
    expect(await revokeDoorAccessForDeactivation({ db: registry({ data: null, error: { message: 'down' } }), links })).toMatchObject({ status: 502 })
    expect(await revokeDoorAccessForDeactivation({ db: registry({ data: [], error: null }), links })).toBeNull()
  })

  it('a studio row that could not be saved is reported', async () => {
    const db = syncDb()
    const from = db.from
    db.from = (t) => ({ ...from(t), insert: async () => ({ error: { message: 'down' } }) })
    const res = await syncStaffAssignments({
      db, id: 'p1', targetBefore: { id: 'p1', profile_locations: [] }, existingByLocation: {}, desiredIds: new Set(['new']),
      desired: [{ location_id: 'new', role: 'staff', is_default: true, unifi_door_access: false }],
    })
    expect(res.unifiErrors[0]).toMatch(/could not be saved/)
  })

  it('skips the revoke when UniFi is not configured for the deleted location', async () => {
    const db = syncDb()
    unifi.getLocationUnifiConfig.mockReturnValue({ configured: false })
    const targetBefore = { id: 'p1', profile_locations: [
      { location_id: 'gone', unifi_door_access: true, unifi_user_id: 'u9', locations: { name: 'Old' } },
    ] }
    await syncStaffAssignments({ db, id: 'p1', targetBefore, desired: [], desiredIds: new Set(), existingByLocation: {} })
    expect(unifi.revokeUnifiUserPolicies).not.toHaveBeenCalled()
    expect(db.calls.deletes).toEqual([['p1', 'gone']])
  })
})

describe('syncStaffAssignments — the saved door state is the real one (ONBOARD.1)', () => {
  const LOC = 'loc-1'
  beforeEach(() => {
    vi.clearAllMocks()
    unifi.getLocationUnifiConfig.mockReturnValue({ configured: true })
    unifi.revokeUnifiUserPolicies.mockResolvedValue(undefined)
    unifi.syncUnifiUserPolicyForRole.mockResolvedValue(undefined)
    unifi.findOrCreateUnifiUser.mockResolvedValue('new-user')
  })
  // syncDb plus the one studio read a newly added studio needs.
  const dbWithStudio = (answer) => {
    const db = syncDb()
    const from = db.from
    db.from = (table) => (table === 'locations'
      ? { select: () => ({ eq: () => ({ maybeSingle: async () => answer }) }) }
      : from(table))
    return db
  }
  const run = (db, a, link) => syncStaffAssignments({
    db, id: 'p1', targetBefore: { id: 'p1', profile_locations: [] },
    desired: [{ location_id: LOC, role: 'staff', is_default: true, ...a }],
    desiredIds: new Set([LOC]), existingByLocation: link ? { [LOC]: link } : {},
  })
  const link = (over) => ({ unifi_door_access: true, unifi_user_id: 'u1', unifi_synced_at: 'before', locations: { name: 'Alpha' }, ...over })

  it('turning on: a UniFi failure is saved as off', async () => {
    const db = syncDb()
    unifi.syncUnifiUserPolicyForRole.mockRejectedValue(new unifi.UnifiError('offline'))
    const res = await run(db, { unifi_door_access: true }, link({ unifi_door_access: false }))
    expect(res.unifiErrors).toEqual(['offline'])
    expect(db.calls.updates[0].row).toMatchObject({ unifi_door_access: false, unifi_synced_at: 'before', role: 'staff' })
  })

  it('a failed grant is taken back; if that fails too, the doors are recorded as on', async () => {
    unifi.syncUnifiUserPolicyForRole.mockRejectedValue(new unifi.UnifiError('timed out'))
    const ok = syncDb()
    await run(ok, { unifi_door_access: true }, link({ unifi_door_access: false, unifi_user_id: null }))
    expect(unifi.revokeUnifiUserPolicies).toHaveBeenCalledWith({ configured: true }, 'new-user')
    expect(ok.calls.updates[0].row.unifi_door_access).toBe(false)

    unifi.revokeUnifiUserPolicies.mockRejectedValue(new unifi.UnifiError('timed out'))
    const bad = syncDb()
    const res = await run(bad, { unifi_door_access: true }, link({ unifi_door_access: false, unifi_user_id: null }))
    expect(bad.calls.updates[0].row).toMatchObject({ unifi_door_access: true, unifi_user_id: 'new-user' })
    expect(res.unifiErrors.join(' ')).toMatch(/may be on/)
  })

  it('turning off, or changing the linked user, with no readable door settings is never saved as done', async () => {
    unifi.getLocationUnifiConfig.mockReturnValue({ configured: false })
    for (const change of [{ unifi_door_access: false }, { unifi_door_access: true, unifi_user_id: 'u2' }]) {
      const db = syncDb()
      const res = await run(db, change, link())
      expect(db.calls.updates[0].row).toMatchObject({ unifi_door_access: true, unifi_user_id: 'u1' })
      expect(res.unifiErrors.join(' ')).toMatch(/could not be turned off/)
    }
  })

  it('doors marked on with no UniFi user: a failed grant to a new one is taken back, or recorded', async () => {
    unifi.syncUnifiUserPolicyForRole.mockRejectedValue(new unifi.UnifiError('timed out'))
    const unlinked = link({ unifi_user_id: null })
    await run(syncDb(), { unifi_door_access: true }, unlinked)
    expect(unifi.revokeUnifiUserPolicies).toHaveBeenCalledWith({ configured: true }, 'new-user')

    unifi.revokeUnifiUserPolicies.mockRejectedValue(new unifi.UnifiError('timed out'))
    const db = syncDb()
    await run(db, { unifi_door_access: true }, unlinked)
    expect(db.calls.updates[0].row).toMatchObject({ unifi_door_access: true, unifi_user_id: 'new-user' })
  })

  it('a role change that fails leaves doors that were already on alone', async () => {
    unifi.syncUnifiUserPolicyForRole.mockRejectedValue(new unifi.UnifiError('timed out'))
    const db = syncDb()
    await run(db, { unifi_door_access: true }, link())
    expect(unifi.revokeUnifiUserPolicies).not.toHaveBeenCalled()
    expect(db.calls.updates[0].row).toMatchObject({ unifi_door_access: true, unifi_user_id: 'u1' })
  })

  it('a door given for a row that could not be saved is taken back; an existing one is left', async () => {
    const failing = () => {
      const db = dbWithStudio({ data: { id: LOC, name: 'Alpha' }, error: null })
      const from = db.from
      const error = { message: 'down' }
      db.from = (t) => (t === 'locations' ? from(t) : {
        ...from(t),
        insert: async () => ({ error }), update: () => ({ eq: () => ({ eq: async () => ({ error }) }) }),
      })
      return db
    }
    await run(failing(), { unifi_door_access: true })
    expect(unifi.revokeUnifiUserPolicies).toHaveBeenCalledWith({ configured: true }, 'new-user')

    unifi.revokeUnifiUserPolicies.mockClear()
    await run(failing(), { unifi_door_access: true }, link())
    expect(unifi.revokeUnifiUserPolicies).not.toHaveBeenCalled()
  })

  it('turning off: a UniFi failure is saved as still on', async () => {
    const db = syncDb()
    unifi.revokeUnifiUserPolicies.mockRejectedValue(new unifi.UnifiError('offline'))
    await run(db, { unifi_door_access: false }, link())
    expect(db.calls.updates[0].row).toMatchObject({ unifi_door_access: true, unifi_user_id: 'u1' })
  })

  it('a newly added studio with doors on gets the door, not just the flag', async () => {
    const db = dbWithStudio({ data: { id: LOC, name: 'Alpha' }, error: null })
    const res = await run(db, { unifi_door_access: true })
    expect(unifi.syncUnifiUserPolicyForRole).toHaveBeenCalledWith({ configured: true }, 'new-user', 'staff')
    expect(db.calls.inserts[0]).toMatchObject({ unifi_door_access: true, unifi_user_id: 'new-user' })
    expect(res.unifiErrors).toEqual([])
  })

  it('a newly added studio that cannot be read is added with doors off, and says so', async () => {
    const db = dbWithStudio({ data: null, error: { message: 'down' } })
    const res = await run(db, { unifi_door_access: true })
    expect(unifi.syncUnifiUserPolicyForRole).not.toHaveBeenCalled()
    expect(db.calls.inserts[0].unifi_door_access).toBe(false)
    expect(res.unifiErrors).toHaveLength(1)
  })

  it('unlinking the UniFi user while turning doors off still turns their doors off', async () => {
    const db = syncDb()
    await run(db, { unifi_door_access: false, unifi_user_id: null }, link())
    expect(unifi.revokeUnifiUserPolicies).toHaveBeenCalledWith({ configured: true }, 'u1')
    expect(db.calls.updates[0].row).toMatchObject({ unifi_door_access: false, unifi_user_id: null })
  })

  it('linking a different UniFi user turns the old one off; if the new one then fails, doors are off', async () => {
    const db = syncDb()
    unifi.syncUnifiUserPolicyForRole.mockRejectedValue(new unifi.UnifiError('offline'))
    await run(db, { unifi_door_access: true, unifi_user_id: 'u2' }, link())
    expect(unifi.revokeUnifiUserPolicies).toHaveBeenCalledWith({ configured: true }, 'u1')
    expect(db.calls.updates[0].row).toMatchObject({ unifi_door_access: false, unifi_user_id: 'u2' })
  })
})

// PERM-AUDIT.3 — server-side sparsification of assignment blobs.
describe('sparsifyAssignmentPermissions', () => {
  function fakeDb(templateRows = []) {
    return {
      from: () => ({
        select: () => ({
          in: () => Promise.resolve({ data: templateRows, error: null }),
        }),
      }),
    }
  }

  it('reduces a full role-default blob to {} (pure inheritance)', async () => {
    const full = hydratePermissions(null, 'staff')
    const out = await sparsifyAssignmentPermissions({
      db: fakeDb(),
      assignments: [{ location_id: 'loc1', role: 'staff', is_default: true, permissions: full }],
    })
    expect(out[0].permissions).toEqual({})
    expect(out[0].is_default).toBe(true) // other fields untouched
  })

  it('keeps only the keys that differ from the role base', async () => {
    const full = hydratePermissions(null, 'staff')
    const edited = { ...full, email: true, mobile: { ...full.mobile, whatsapp: true } }
    const out = await sparsifyAssignmentPermissions({
      db: fakeDb(),
      assignments: [{ location_id: 'loc1', role: 'staff', permissions: edited }],
    })
    expect(out[0].permissions).toEqual({ email: true, mobile: { whatsapp: true } })
  })

  it('diffs against the role TEMPLATE when one exists (mig 364)', async () => {
    // Template already grants email to staff at loc1 — an edited blob
    // with email:true therefore matches the base and stores nothing.
    const template = { email: true }
    const base = hydratePermissions(null, 'staff', template)
    const out = await sparsifyAssignmentPermissions({
      db: fakeDb([{ location_id: 'loc1', role: 'staff', employment_type: 'all', permissions: template }]),
      assignments: [{ location_id: 'loc1', role: 'staff', permissions: base }],
    })
    expect(out[0].permissions).toEqual({})
  })

  // RECEPTION.2 (mig 367) — employment-type variants in the diff base.
  it('layers the employment-type variant over the all row when employmentType is passed', async () => {
    const rows = [
      { location_id: 'loc1', role: 'staff', employment_type: 'all', permissions: { email: true } },
      { location_id: 'loc1', role: 'staff', employment_type: 'contractor', permissions: { mobile: { tv_displays: true } } },
    ]
    // A contractor whose blob matches defaults + all + contractor
    // variant exactly → stores nothing.
    const base = hydratePermissions(null, 'staff', { email: true, mobile: { tv_displays: true } })
    const out = await sparsifyAssignmentPermissions({
      db: fakeDb(rows),
      assignments: [{ location_id: 'loc1', role: 'staff', permissions: base }],
      employmentType: 'contractor',
    })
    expect(out[0].permissions).toEqual({})
  })

  it('ignores variant rows for a non-matching employment type', async () => {
    const rows = [
      { location_id: 'loc1', role: 'staff', employment_type: 'contractor', permissions: { mobile: { tv_displays: true } } },
    ]
    // An FTE with tv_displays on differs from THEIR base (no variant
    // applies) → the key is stored as a per-user override.
    const full = hydratePermissions(null, 'staff')
    const edited = { ...full, mobile: { ...full.mobile, tv_displays: true } }
    const out = await sparsifyAssignmentPermissions({
      db: fakeDb(rows),
      assignments: [{ location_id: 'loc1', role: 'staff', permissions: edited }],
      employmentType: 'fte',
    })
    expect(out[0].permissions).toEqual({ mobile: { tv_displays: true } })
  })

  it('preserves the non-boolean mobile extras', async () => {
    const full = hydratePermissions(null, 'staff')
    const layout = { bar: ['studio'], allowed: ['studio', 'invoices'] }
    const edited = { ...full, mobile: { ...full.mobile, layout, lead_time_overrides: { tasks: 60 } } }
    const out = await sparsifyAssignmentPermissions({
      db: fakeDb(),
      assignments: [{ location_id: 'loc1', role: 'staff', permissions: edited }],
    })
    expect(out[0].permissions.mobile.layout).toEqual(layout)
    expect(out[0].permissions.mobile.lead_time_overrides).toEqual({ tasks: 60 })
  })

  it('an already-sparse blob passes through unchanged (idempotent)', async () => {
    const out = await sparsifyAssignmentPermissions({
      db: fakeDb(),
      assignments: [{ location_id: 'loc1', role: 'staff', permissions: { email: true } }],
    })
    expect(out[0].permissions).toEqual({ email: true })
  })
})
