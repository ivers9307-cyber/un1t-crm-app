// src/app/api/staff/[id]/route.login-access.test.js
// ACTIVEUSER.1 — deactivating must actually END the person's sessions, and
// reactivating must restore them. The rules live in @/lib/staff-login-access
// (real here, against a fake auth admin); this file pins how the two routes
// that flip `profiles.active` drive it:
//   DELETE /api/staff/[id]            the Deactivate button
//   PUT    /api/staff/[id] {active}   the form's Active toggle + Reactivate
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
// ROLESWEEP.1c — the REAL per-location role helpers (pure: role-at-location).
vi.mock('@/lib/auth', async () => ({ ...(await vi.importActual('@/lib/role-at-location')), getCurrentUser: vi.fn() }))
vi.mock('@/lib/unifi-access', () => ({
  getUnifiConfig: vi.fn(async () => ({ configured: false })),
  revokeUnifiUserPolicies: vi.fn(),
  findOrCreateUnifiUser: vi.fn(),
  syncUnifiUserPolicyForRole: vi.fn(),
  UnifiError: class UnifiError extends Error {},
}))
vi.mock('@/lib/audit', () => ({ logAuditEvent: vi.fn(async () => {}) }))
vi.mock('@/lib/profile-compensation', async (importOriginal) => ({
  ...(await importOriginal()),
  upsertCompensationForProfile: vi.fn(async () => ({ ok: true })),
}))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

const { createServerClient } = await import('@/lib/supabase')
const { getCurrentUser } = await import('@/lib/auth')
const { getUnifiConfig, revokeUnifiUserPolicies, syncUnifiUserPolicyForRole } = await import('@/lib/unifi-access')
const { logAuditEvent } = await import('@/lib/audit')
const { upsertCompensationForProfile } = await import('@/lib/profile-compensation')
const { fakeDb, queriesOf } = await import('@/lib/time-off.test-helpers')
const { AUTH_BAN_DURATION } = await import('@/lib/staff-tombstone')
const { PUT, DELETE } = await import('./route.js')

const ID = '10000000-0000-0000-0000-000000000003'
const MASTER = { id: 'master-1', isMaster: true, role: 'master', full_name: 'Master One', email: 'master@example.test', rolesByLocation: {} }
const PROFILE = {
  id: ID, email: 'coach@example.test', full_name: 'A Coach', role: 'staff', active: true, deleted_at: null,
  unifi_door_access: false, permissions: {}, employment_type: 'fte',
  profile_locations: [{ location_id: 'loc-1', role: 'staff', unifi_door_access: false, locations: { id: 'loc-1', name: 'Studio One' } }],
}

// `events` records profiles writes and auth-admin calls in ONE list, so a test
// can assert the ORDER: the ban must come after the deactivation has landed.
function makeDb({ profile = PROFILE, writeError = null, contact = null, hostUser = null, banError = null, authUser = null, registryError = null } = {}) {
  const events = []
  let current = profile
  const db = fakeDb((q) => {
    if (q.table === 'profiles' && q.action === 'select') return { data: current, error: current ? null : { message: 'no rows' } }
    if (q.table === 'profiles' && q.action === 'update') {
      events.push(['profiles.update', q.payload])
      if (writeError) return { data: null, error: writeError }
      current = { ...current, ...q.payload }
      return { data: null, error: null }
    }
    if (q.table === 'profile_locations' && q.action === 'update') {
      events.push(['profile_locations.update', q.payload])
      // Applied to the embedded rows, as the database would: the route re-reads
      // them to keep the legacy profiles.unifi_door_access flag in step.
      if (current?.profile_locations) {
        current = {
          ...current,
          profile_locations: current.profile_locations.map((l) => (
            !q.eq.location_id || q.eq.location_id === l.location_id ? { ...l, ...q.payload, locations: l.locations } : l
          )),
        }
      }
      return { data: null, error: null }
    }
    if (q.table === 'profile_locations') return { data: null, error: null }
    if (q.table === 'location_role_permissions') return { data: [], error: null }
    // Read, and holding no door system: nothing to turn off.
    if (q.table === 'channel_connections') return { data: registryError ? null : [], error: registryError }
    if (q.table === 'contacts') return { data: contact, error: null }
    if (q.table === 'host_users') return { data: hostUser, error: null }
    if (q.table === 'staff_setups') return { data: null, error: null } // here before setup existed
    throw new Error(`unexpected ${q.action} on ${q.table}`)
  })
  db.auth = {
    admin: {
      updateUserById: vi.fn(async (id, patch) => { events.push(['auth.update', patch]); return { data: {}, error: banError } }),
      getUserById: vi.fn(async () => { events.push(['auth.read']); return { data: { user: authUser || { id: ID, banned_until: null } }, error: null } }),
      deleteUser: vi.fn(),
    },
  }
  db.events = events
  return db
}

const del = () => new Request(`http://localhost/api/staff/${ID}`, { method: 'DELETE' })
const put = (body) => new Request(`http://localhost/api/staff/${ID}`, {
  method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
})
const props = { params: Promise.resolve({ id: ID }) }
const use = (db) => { createServerClient.mockReturnValue(db); return db }

// clearAllMocks keeps implementations, so a test that configures UniFi and then
// FAILS before its own reset would leak `configured: true` into the next one.
beforeEach(() => {
  vi.clearAllMocks()
  getCurrentUser.mockResolvedValue(MASTER)
  getUnifiConfig.mockResolvedValue({ configured: false })
})

describe('DELETE /api/staff/[id] — deactivate ends the sessions', () => {
  it('writes active=false FIRST, then bans the login — and only bans it', async () => {
    const db = use(makeDb())
    const res = await DELETE(del(), props)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { login: 'banned', doors_open: false } })
    expect(db.events).toEqual([
      ['profiles.update', { active: false, unifi_door_access: false }],
      ['auth.update', { ban_duration: AUTH_BAN_DURATION }],
    ])
    expect(db.auth.admin.deleteUser).not.toHaveBeenCalled()
  })

  it('a REFUSED deactivation (mig 080: the last active master) bans nobody', async () => {
    const db = use(makeDb({ writeError: { message: 'Cannot deactivate the last active master' } }))
    const res = await DELETE(del(), props)
    expect(res.status).toBe(400)
    expect((await res.json()).success).toBe(false)
    expect(db.auth.admin.updateUserById).not.toHaveBeenCalled()
  })

  it('a FAILED ban does not fail or undo the deactivation: success + a warning the UI can show', async () => {
    const db = use(makeDb({ banError: { message: 'gotrue 500' } }))
    const res = await DELETE(del(), props)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data).toEqual({ login: 'ban_failed', doors_open: false })
    expect(body.warning).toMatch(/disabling their login failed/)
    // Nothing flips `active` back.
    expect(queriesOf(db, 'profiles', 'update').map((q) => q.payload)).toEqual([{ active: false, unifi_door_access: false }])
    // The audit row records what really happened to the login.
    expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      action: 'profile.deactivated', details: { via: 'staff_delete', login: 'ban_failed', doors_open_at: [] },
    }))
  })

  it('a login that is ALSO a gym member is left alone, and the operator is told', async () => {
    const db = use(makeDb({ contact: { id: 'c1' } }))
    const body = await (await DELETE(del(), props)).json()
    expect(body.success).toBe(true)
    expect(body.data).toEqual({ login: 'kept_member_login', doors_open: false })
    expect(body.warning).toMatch(/also a gym member login/)
    expect(db.auth.admin.updateUserById).not.toHaveBeenCalled()
  })

  it('deactivating an ALREADY inactive profile is the retry: it bans again, idempotently', async () => {
    const db = use(makeDb({ profile: { ...PROFILE, active: false } }))
    expect((await DELETE(del(), props)).status).toBe(200)
    expect(db.auth.admin.updateUserById).toHaveBeenCalledWith(ID, { ban_duration: AUTH_BAN_DURATION })
  })

  it('a tombstone is 404: never re-deactivated, never banned or unbanned from here', async () => {
    const db = use(makeDb({ profile: { ...PROFILE, active: false, deleted_at: '2026-09-19T10:00:00Z' } }))
    expect((await DELETE(del(), props)).status).toBe(404)
    expect(db.events).toEqual([])
  })

  it('a studio agent\'s identity row is 404: it is not staff (MCPAGENT.1)', async () => {
    const db = use(makeDb({ profile: { ...PROFILE, active: false, is_service_account: true } }))
    expect((await DELETE(del(), props)).status).toBe(404)
    expect(db.events).toEqual([])
  })

  it('an id that does not exist is 404 (it used to answer success having changed nothing)', async () => {
    const db = use(makeDb({ profile: null }))
    expect((await DELETE(del(), props)).status).toBe(404)
    expect(db.events).toEqual([])
  })

  // ONBOARD.2 — it used to abort with a 502 here, leaving their access AND doors.
  const withDoor = { ...PROFILE, profile_locations: [{ ...PROFILE.profile_locations[0], unifi_door_access: true, unifi_user_id: 'u-1' }] }
  it('closes the account and the login even when the door system is down, and says which doors may still be on', async () => {
    getUnifiConfig.mockResolvedValue({ configured: true })
    revokeUnifiUserPolicies.mockRejectedValueOnce(new Error('controller offline'))
    const db = use(makeDb({ profile: withDoor }))
    const res = await DELETE(del(), props)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data).toEqual({ login: 'banned', doors_open: true })
    expect(body.warning).toMatch(/Studio One.*doors may still be on/)
    // The door flag is left on: it is the record the Archived tab retries from.
    expect(db.events).toEqual([
      ['profiles.update', { active: false, unifi_door_access: false }],
      ['auth.update', { ban_duration: AUTH_BAN_DURATION }],
    ])
    expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ details: expect.objectContaining({ doors_open_at: ['loc-1'] }) }))

    // Pressing again is the retry.
    expect((await (await DELETE(del(), props)).json()).data.doors_open).toBe(false)
    expect(db.events.at(-1)).toEqual(['profile_locations.update', { unifi_door_access: false }])
  })

  it('door settings that could not be read are not taken as doors off', async () => {
    const db = use(makeDb({ profile: withDoor, registryError: { message: 'down' } }))
    expect((await (await DELETE(del(), props)).json()).data).toEqual({ login: 'banned', doors_open: true })
    expect(db.events.some(([t]) => t === 'profile_locations.update')).toBe(false)
  })

  it('guards are unchanged: 401, 403 for a non-owner, 400 for yourself', async () => {
    const db = use(makeDb())
    getCurrentUser.mockResolvedValue(null)
    expect((await DELETE(del(), props)).status).toBe(401)
    getCurrentUser.mockResolvedValue({ id: 'm', isMaster: false, role: 'manager' })
    expect((await DELETE(del(), props)).status).toBe(403)
    getCurrentUser.mockResolvedValue({ ...MASTER, id: ID })
    expect((await DELETE(del(), props)).status).toBe(400)
    expect(db.events).toEqual([])
  })
})

// B1 — DELETE gated only on location OVERLAP, so owner A could deactivate — and
// now BAN — peer owner B at a studio they share (prod has a two-owner studio),
// while PUT refused the same pair via canEditStaffMember.
describe('DELETE /api/staff/[id] — who may deactivate whom (canEditStaffMember, as on PUT)', () => {
  const OWNER = { id: 'owner-a', isMaster: false, role: 'owner', full_name: 'Owner A', email: 'a@example.test', rolesByLocation: { 'loc-1': 'owner' } }
  const peerOwner = { ...PROFILE, role: 'owner', profile_locations: [{ ...PROFILE.profile_locations[0], role: 'owner' }] }

  it('owner → PEER OWNER at a shared studio: 403 with PUT\'s wording, nothing written, nobody banned', async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const db = use(makeDb({ profile: peerOwner }))
    const res = await DELETE(del(), props)
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('Owners cannot edit other owners. Ask a master to make this change.')
    expect(db.events).toEqual([])
    expect(db.auth.admin.updateUserById).not.toHaveBeenCalled()
  })

  it('owner → staff at their studio: allowed, and banned', async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const db = use(makeDb())
    expect((await DELETE(del(), props)).status).toBe(200)
    expect(db.auth.admin.updateUserById).toHaveBeenCalledWith(ID, { ban_duration: AUTH_BAN_DURATION })
  })

  it('master → owner: allowed', async () => {
    const db = use(makeDb({ profile: peerOwner }))
    expect((await DELETE(del(), props)).status).toBe(200)
    expect(db.auth.admin.updateUserById).toHaveBeenCalled()
  })

  it('reads the target\'s role — a select without it could never refuse', async () => {
    const db = use(makeDb())
    await DELETE(del(), props)
    expect(queriesOf(db, 'profiles', 'select')[0].columns).toMatch(/\brole\b/)
  })
})

describe('PUT /api/staff/[id] — the Active toggle and the Reactivate button', () => {
  it('active:false bans after the profile write', async () => {
    const db = use(makeDb())
    const res = await PUT(put({ active: false }), props)
    expect(res.status).toBe(200)
    // (review S4) the transition also clears the door flags, as DELETE does.
    expect(db.events).toEqual([
      ['profiles.update', { active: false, unifi_door_access: false }],
      ['auth.update', { ban_duration: AUTH_BAN_DURATION }],
    ])
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.warning).toBeUndefined()
  })

  it('active:false whose write is REFUSED bans nobody', async () => {
    const db = use(makeDb({ writeError: { message: 'Cannot deactivate the last active master' } }))
    expect((await PUT(put({ active: false }), props)).status).toBe(400)
    expect(db.auth.admin.updateUserById).not.toHaveBeenCalled()
  })

  it('active:false with a failed ban still succeeds, with the warning', async () => {
    use(makeDb({ banError: { message: 'gotrue 500' } }))
    const res = await PUT(put({ active: false }), props)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.active).toBe(false)
    expect(body.warning).toMatch(/disabling their login failed/)
  })

  it('active:true on an INACTIVE profile lifts the ban (no read first)', async () => {
    const db = use(makeDb({ profile: { ...PROFILE, active: false } }))
    const res = await PUT(put({ active: true }), props)
    expect(res.status).toBe(200)
    expect(db.events).toEqual([
      ['profiles.update', { active: true }],
      ['auth.update', { ban_duration: 'none' }],
    ])
  })

  it('a FAILED unban is an ERROR (502, login_restore_failed) — the person cannot sign in — and the profile stays reactivated', async () => {
    const db = use(makeDb({ profile: { ...PROFILE, active: false }, banError: { message: 'gotrue 500' } }))
    const res = await PUT(put({ active: true }), props)
    expect(res.status).toBe(502)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.login_restore_failed).toBe(true)
    expect(body.error).toMatch(/cannot sign in/)
    expect(queriesOf(db, 'profiles', 'update').map((q) => q.payload)).toEqual([{ active: true }])
  })

  it('THE RETRY: active:true on an already-active profile that is STILL banned lifts the ban', async () => {
    const db = use(makeDb({ authUser: { id: ID, banned_until: '2126-01-01T00:00:00Z' } }))
    expect((await PUT(put({ active: true }), props)).status).toBe(200)
    expect(db.events).toContainEqual(['auth.read'])
    expect(db.events).toContainEqual(['auth.update', { ban_duration: 'none' }])
  })

  it('an ordinary save of an active, unbanned profile reads the ban state and writes NOTHING to the login', async () => {
    const db = use(makeDb())
    expect((await PUT(put({ active: true, full_name: 'A Coach' }), props)).status).toBe(200)
    expect(db.auth.admin.updateUserById).not.toHaveBeenCalled()
  })

  it('a save that does not mention `active` (mobile) never touches the auth admin API', async () => {
    const db = use(makeDb())
    expect((await PUT(put({ full_name: 'Renamed Coach' }), props)).status).toBe(200)
    expect(db.auth.admin.updateUserById).not.toHaveBeenCalled()
    expect(db.auth.admin.getUserById).not.toHaveBeenCalled()
  })

  it('a studio agent\'s identity row is 404 and is never edited as staff (MCPAGENT.1)', async () => {
    const db = use(makeDb({ profile: { ...PROFILE, active: false, is_service_account: true } }))
    expect((await PUT(put({ active: true }), props)).status).toBe(404)
    expect(db.events).toEqual([])
  })

  it('a tombstone is still 404 and its login is never touched', async () => {
    const db = use(makeDb({ profile: { ...PROFILE, active: false, deleted_at: '2026-09-19T10:00:00Z' } }))
    expect((await PUT(put({ active: true }), props)).status).toBe(404)
    expect(db.events).toEqual([])
  })
})

// ── Review round 2 ──────────────────────────────────────────────────────────
const LOC = 'a0000000-0000-0000-0000-0000000000b1'
const DOOR_PROFILE = {
  ...PROFILE,
  unifi_door_access: true,
  profile_locations: [{
    location_id: LOC, role: 'staff', is_default: true, unifi_door_access: true, unifi_user_id: 'unifi-u1',
    permissions: {}, locations: { id: LOC, name: 'Studio One' },
  }],
}

describe('PUT — S3: nobody deactivates THEMSELVES (it would now ban them)', () => {
  it('400 with DELETE\'s copy, nothing written, nobody banned — a master included', async () => {
    getCurrentUser.mockResolvedValue({ ...MASTER, id: ID })
    const db = use(makeDb())
    const res = await PUT(put({ active: false }), props)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Cannot deactivate your own account')
    expect(db.events).toEqual([])
  })
  it('a master may still save their own profile with active:true', async () => {
    getCurrentUser.mockResolvedValue({ ...MASTER, id: ID })
    use(makeDb())
    expect((await PUT(put({ active: true, full_name: 'Me' }), props)).status).toBe(200)
  })
})

describe('PUT — S4: "deactivate" means ONE thing (doors too), on the true→false transition only', () => {
  it('closes the account, bans the login, then turns the doors off and records it', async () => {
    getUnifiConfig.mockResolvedValue({ configured: true })
    const db = use(makeDb({ profile: DOOR_PROFILE }))
    const res = await PUT(put({ active: false }), props)
    expect(res.status).toBe(200)
    expect(revokeUnifiUserPolicies).toHaveBeenCalledWith({ configured: true }, 'unifi-u1')
    expect(db.events).toEqual([
      ['profiles.update', { active: false, unifi_door_access: false }],
      ['auth.update', { ban_duration: AUTH_BAN_DURATION }],
      ['profile_locations.update', { unifi_door_access: false }],
    ])
    getUnifiConfig.mockResolvedValue({ configured: false })
  })

  it('a UniFi failure never keeps them in: the account is closed and the doors are reported, whatever else the save did', async () => {
    getUnifiConfig.mockResolvedValue({ configured: true })
    revokeUnifiUserPolicies.mockRejectedValue(new Error('controller offline'))
    const db = use(makeDb({ profile: DOOR_PROFILE }))
    const res = await PUT(put({
      active: false, full_name: 'Renamed',
      assignments: [{ location_id: LOC, role: 'staff', is_default: true, unifi_door_access: true, permissions: {} }],
    }), props)
    expect(res.status).toBe(200)
    expect((await res.json()).warning).toMatch(/Studio One.*doors may still be on/)
    expect(db.auth.admin.updateUserById).toHaveBeenCalledWith(ID, { ban_duration: AUTH_BAN_DURATION })
    // The assignment write keeps the flag and the UniFi user: that is the record.
    const [row] = db.events.filter(([t]) => t === 'profile_locations.update').map(([, p]) => p)
    expect(row).toMatchObject({ unifi_door_access: true, unifi_user_id: 'unifi-u1' })
    revokeUnifiUserPolicies.mockReset()
  })

  it('the form\'s own assignments cannot re-grant the door in the same save', async () => {
    getUnifiConfig.mockResolvedValue({ configured: true })
    const { syncUnifiUserPolicyForRole } = await import('@/lib/unifi-access')
    const db = use(makeDb({ profile: DOOR_PROFILE }))
    const res = await PUT(put({
      active: false,
      assignments: [{ location_id: LOC, role: 'staff', is_default: true, unifi_door_access: true, permissions: {} }],
    }), props)
    expect(res.status).toBe(200)
    expect(syncUnifiUserPolicyForRole).not.toHaveBeenCalled()
    const rowWrites = db.events.filter(([t]) => t === 'profile_locations.update').map(([, p]) => p.unifi_door_access)
    expect(rowWrites.every((v) => v === false)).toBe(true)
    getUnifiConfig.mockResolvedValue({ configured: false })
  })

  it('saving a closed account again retries only what is still owed', async () => {
    getUnifiConfig.mockResolvedValue({ configured: true })
    const off = { ...DOOR_PROFILE, active: false, unifi_door_access: false, profile_locations: [{ ...DOOR_PROFILE.profile_locations[0], unifi_door_access: false }] }
    let db = use(makeDb({ profile: off }))
    expect((await PUT(put({ active: false }), props)).status).toBe(200)
    expect(revokeUnifiUserPolicies).not.toHaveBeenCalled()
    expect(db.events).toEqual([
      ['profiles.update', { active: false }],
      ['auth.update', { ban_duration: AUTH_BAN_DURATION }],
    ])
    db = use(makeDb({ profile: { ...DOOR_PROFILE, active: false } }))
    await PUT(put({ active: false }), props)
    expect(revokeUnifiUserPolicies).toHaveBeenCalledTimes(1)
    expect(db.events).toContainEqual(['profile_locations.update', { unifi_door_access: false }])
  })

  it('reactivating turns off doors that never went off, and says so when they still will not', async () => {
    getUnifiConfig.mockResolvedValue({ configured: true })
    use(makeDb({ profile: { ...DOOR_PROFILE, active: false } }))
    expect((await (await PUT(put({ active: true }), props)).json()).notice).toMatch(/stays off until/)
    revokeUnifiUserPolicies.mockRejectedValueOnce(new Error('controller offline'))
    use(makeDb({ profile: { ...DOOR_PROFILE, active: false } }))
    expect((await (await PUT(put({ active: true }), props)).json()).notice).toMatch(/Studio One were never turned off/)
  })

  it('an owner reactivating never gives doors back at a studio they do not own', async () => {
    getUnifiConfig.mockResolvedValue({ configured: true })
    const OTHER = '20000000-0000-0000-0000-000000000009'
    const link = DOOR_PROFILE.profile_locations[0]
    const profile = { ...DOOR_PROFILE, active: false, profile_locations: [
      { ...link, unifi_door_access: false },
      { ...link, location_id: OTHER, is_default: false, unifi_user_id: 'unifi-u2', locations: { id: OTHER, name: 'Studio Two' } },
    ] }
    getCurrentUser.mockResolvedValue({ id: 'owner-1', isMaster: false, role: 'owner', email: 'owner@example.test', rolesByLocation: { [LOC]: 'owner' } })
    const save = async () => (await PUT(put({ active: true, assignments: [{ location_id: LOC, role: 'staff', is_default: true, unifi_door_access: true, unifi_user_id: 'unifi-u1', permissions: {} }] }), props)).json()
    // The door system will not turn the old door off: it is kept as it is and said, never given again.
    revokeUnifiUserPolicies.mockRejectedValueOnce(new Error('controller offline'))
    const db = use(makeDb({ profile }))
    expect((await save()).notice).toMatch(/Studio Two were never turned off/)
    expect(syncUnifiUserPolicyForRole.mock.calls.map((c) => c[1])).toEqual(['unifi-u1'])
    expect(db.events.filter(([e, p]) => e === 'profile_locations.update' && p.location_id === OTHER)[0][1].unifi_door_access).toBe(true)
    // It answers: the door goes off, and stays off.
    syncUnifiUserPolicyForRole.mockClear()
    revokeUnifiUserPolicies.mockClear()
    use(makeDb({ profile }))
    expect((await save()).success).toBe(true)
    expect(revokeUnifiUserPolicies.mock.calls.map((c) => c[1])).toContain('unifi-u2')
    expect(syncUnifiUserPolicyForRole.mock.calls.map((c) => c[1])).toEqual(['unifi-u1'])
  })
})

describe('PUT — S5: the login outcome rides EVERY response once the profiles write has landed', () => {
  it('(a) unban fails AND a UniFi sync error occurs: the 502 carries BOTH', async () => {
    // getUnifiConfig → not configured, door toggle ON → applyDoorAccessChange throws.
    const db = use(makeDb({ profile: { ...DOOR_PROFILE, active: false, unifi_door_access: false, profile_locations: [{ ...DOOR_PROFILE.profile_locations[0], unifi_door_access: false }] }, banError: { message: 'gotrue 500' } }))
    const res = await PUT(put({
      active: true,
      assignments: [{ location_id: LOC, role: 'staff', is_default: true, unifi_door_access: true, permissions: {} }],
    }), props)
    expect(res.status).toBe(502)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.unifi_failed).toBe(true)
    expect(body.login_restore_failed).toBe(true)
    expect(body.error).toMatch(/UniFi Access is not configured/)
    expect(body.error).toMatch(/cannot sign in/)
    expect(db.events).toContainEqual(['auth.update', { ban_duration: 'none' }])
  })

  it('(b) a compensation failure AFTER the profiles write still runs the unban, and says so if it failed', async () => {
    upsertCompensationForProfile.mockResolvedValueOnce({ ok: false, error: 'rls' })
    const db = use(makeDb({ profile: { ...PROFILE, active: false }, banError: { message: 'gotrue 500' } }))
    const res = await PUT(put({ active: true, hourly_rate: 20 }), props)
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error).toMatch(/compensation: rls/)
    expect(body.error).toMatch(/cannot sign in/)
    expect(body.login_restore_failed).toBe(true)
    expect(db.events).toContainEqual(['auth.update', { ban_duration: 'none' }])
  })

  it('(b) the same failure with a GOOD unban: reactivated and signed-in-able, still a 400 for the pay', async () => {
    upsertCompensationForProfile.mockResolvedValueOnce({ ok: false, error: 'rls' })
    const db = use(makeDb({ profile: { ...PROFILE, active: false } }))
    const res = await PUT(put({ active: true, hourly_rate: 20 }), props)
    expect(res.status).toBe(400)
    expect((await res.json()).login_restore_failed).toBeUndefined()
    expect(db.events).toContainEqual(['auth.update', { ban_duration: 'none' }])
  })

  it('(b) deactivating: the comp failure still bans, and a ban warning rides the 400', async () => {
    upsertCompensationForProfile.mockResolvedValueOnce({ ok: false, error: 'rls' })
    const db = use(makeDb({ banError: { message: 'gotrue 500' } }))
    const res = await PUT(put({ active: false, hourly_rate: 20 }), props)
    expect(res.status).toBe(400)
    expect((await res.json()).warning).toMatch(/disabling their login failed/)
    expect(db.auth.admin.updateUserById).toHaveBeenCalled()
  })

  it('a profiles write that did NOT land still touches no login', async () => {
    const db = use(makeDb({ profile: { ...PROFILE, active: false }, writeError: { message: 'nope' } }))
    expect((await PUT(put({ active: true }), props)).status).toBe(400)
    expect(db.auth.admin.updateUserById).not.toHaveBeenCalled()
  })
})

describe('nits — a kept login warns ONCE, and a retry is not a second deactivation', () => {
  it('PUT: saving an ALREADY inactive profile whose login is kept shows no warning (the form would never navigate)', async () => {
    use(makeDb({ profile: { ...PROFILE, active: false }, contact: { id: 'c1' } }))
    const body = await (await PUT(put({ active: false, full_name: 'A Coach' }), props)).json()
    expect(body.success).toBe(true)
    expect(body.warning).toBeUndefined()
  })
  it('PUT: the TRANSITION with a kept login does warn', async () => {
    use(makeDb({ contact: { id: 'c1' } }))
    expect((await (await PUT(put({ active: false }), props)).json()).warning).toMatch(/also a gym member/)
  })
  it('PUT: an already inactive profile whose ban is attempted and FAILS still warns', async () => {
    use(makeDb({ profile: { ...PROFILE, active: false }, banError: { message: 'gotrue 500' } }))
    expect((await (await PUT(put({ active: false }), props)).json()).warning).toMatch(/disabling their login failed/)
  })
  it('DELETE "Try again" on an already inactive profile logs its OWN action, not a second profile.deactivated', async () => {
    use(makeDb({ profile: { ...PROFILE, active: false } }))
    expect((await DELETE(del(), props)).status).toBe(200)
    const actions = logAuditEvent.mock.calls.map(([e]) => e.action)
    expect(actions).toEqual(['profile.deactivation_login_step_retried'])
  })
  it('DELETE on an ACTIVE profile still logs profile.deactivated, once', async () => {
    use(makeDb())
    await DELETE(del(), props)
    expect(logAuditEvent.mock.calls.map(([e]) => e.action)).toEqual(['profile.deactivated'])
  })
})

// ── Review round 3 ──────────────────────────────────────────────────────────
describe('R2-S1 — an owner can never deactivate (and ban) a MASTER', () => {
  const OWNER = { id: 'owner-a', isMaster: false, role: 'owner', full_name: 'Owner A', email: 'a@example.test', rolesByLocation: { [LOC]: 'owner' } }
  // The master holds a row AT the owner's studio, with a live door: exactly the
  // shape that used to pass, and whose UniFi revoke ran BEFORE mig 080 refused.
  const masterAtStudio = { ...DOOR_PROFILE, role: 'master' }

  it.each([
    ['DELETE', () => DELETE(del(), props)],
    ['PUT active:false', () => PUT(put({ active: false }), props)],
  ])('%s: 403, NO UniFi call, NO write, NO ban', async (_label, call) => {
    getCurrentUser.mockResolvedValue(OWNER)
    getUnifiConfig.mockResolvedValue({ configured: true })
    const db = use(makeDb({ profile: masterAtStudio }))
    const res = await call()
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('Owners cannot edit a master account. Ask a master to make this change.')
    expect(revokeUnifiUserPolicies).not.toHaveBeenCalled()
    expect(db.events).toEqual([])
    getUnifiConfig.mockResolvedValue({ configured: false })
  })

  it('a master may still deactivate another master (mig 080 guards the last one)', async () => {
    const db = use(makeDb({ profile: masterAtStudio }))
    expect((await DELETE(del(), props)).status).toBe(200)
    expect(db.auth.admin.updateUserById).toHaveBeenCalled()
  })
})

describe('R2-S2 — a save that ENDS inactive can never grant a door', () => {
  const doorOn = [{ location_id: LOC, role: 'staff', is_default: true, unifi_door_access: true, permissions: {} }]
  const inactiveDoorOff = {
    ...DOOR_PROFILE, active: false, unifi_door_access: false,
    profile_locations: [{ ...DOOR_PROFILE.profile_locations[0], unifi_door_access: false }],
  }
  const expectNoGrant = async (db) => {
    const { syncUnifiUserPolicyForRole, findOrCreateUnifiUser } = await import('@/lib/unifi-access')
    expect(syncUnifiUserPolicyForRole).not.toHaveBeenCalled()
    expect(findOrCreateUnifiUser).not.toHaveBeenCalled()
    const rowWrites = db.events.filter(([t]) => t === 'profile_locations.update').map(([, p]) => p.unifi_door_access)
    expect(rowWrites.length).toBeGreaterThan(0)
    expect(rowWrites.every((v) => v === false)).toBe(true)
  }

  it('STALE FORM: someone else already deactivated them; this form (active, door on) turns Active off and saves', async () => {
    getUnifiConfig.mockResolvedValue({ configured: true })
    const db = use(makeDb({ profile: inactiveDoorOff }))
    expect((await PUT(put({ active: false, assignments: doorOn }), props)).status).toBe(200)
    await expectNoGrant(db)
    getUnifiConfig.mockResolvedValue({ configured: false })
  })

  it('TOGGLE ON while inactive: a body that does not mention `active` cannot grant a door to an inactive profile', async () => {
    getUnifiConfig.mockResolvedValue({ configured: true })
    const db = use(makeDb({ profile: inactiveDoorOff }))
    expect((await PUT(put({ assignments: doorOn }), props)).status).toBe(200)
    await expectNoGrant(db)
    getUnifiConfig.mockResolvedValue({ configured: false })
  })

  it('control: REACTIVATING with the door toggle on does grant it (the operator asked for it)', async () => {
    getUnifiConfig.mockResolvedValue({ configured: true })
    const { syncUnifiUserPolicyForRole } = await import('@/lib/unifi-access')
    use(makeDb({ profile: inactiveDoorOff }))
    expect((await PUT(put({ active: true, assignments: doorOn }), props)).status).toBe(200)
    expect(syncUnifiUserPolicyForRole).toHaveBeenCalled()
    getUnifiConfig.mockResolvedValue({ configured: false })
  })
})

describe('R2-S3 — a retry that comes back kept_unverified AGAIN still warns', () => {
  it('already inactive + the member/host check fails again → warning, so the form does not navigate away on a clean-looking success', async () => {
    const db = makeDb({ profile: { ...PROFILE, active: false } })
    const from = db.from.bind(db)
    db.from = (table) => {
      const chain = from(table)
      if (table === 'contacts') chain.maybeSingle = async () => ({ data: null, error: { message: 'db blip' } })
      return chain
    }
    use(db)
    const body = await (await PUT(put({ active: false }), props)).json()
    expect(body.success).toBe(true)
    expect(body.warning).toMatch(/could not check/)
  })
})

describe('nits round 3', () => {
  it('reactivate success tells the operator door access stays off', async () => {
    use(makeDb({ profile: { ...PROFILE, active: false } }))
    const body = await (await PUT(put({ active: true }), props)).json()
    expect(body.success).toBe(true)
    expect(body.notice).toBe('Door access stays off until you turn it back on.')
    expect(body.notice).not.toMatch(/[—–]/)
  })
  it('…but not when the same save turned a door back ON (it would be false)', async () => {
    getUnifiConfig.mockResolvedValue({ configured: true })
    use(makeDb({ profile: { ...DOOR_PROFILE, active: false, unifi_door_access: false, profile_locations: [{ ...DOOR_PROFILE.profile_locations[0], unifi_door_access: false }] } }))
    const body = await (await PUT(put({ active: true, assignments: [{ location_id: LOC, role: 'staff', is_default: true, unifi_door_access: true, permissions: {} }] }), props)).json()
    expect(body.success).toBe(true)
    expect(body.notice).toBeUndefined()
    getUnifiConfig.mockResolvedValue({ configured: false })
  })
  it('…and only on the real false→true flip', async () => {
    use(makeDb())
    expect((await (await PUT(put({ active: true }), props)).json()).notice).toBeUndefined()
  })

  it('the audit row is written whenever the transition LANDED, even when a later step returns early (comp 400)', async () => {
    upsertCompensationForProfile.mockResolvedValueOnce({ ok: false, error: 'rls' })
    use(makeDb())
    expect((await PUT(put({ active: false, hourly_rate: 20 }), props)).status).toBe(400)
    expect(logAuditEvent.mock.calls.map(([e]) => e.action)).toEqual(['profile.deactivated'])
    expect(logAuditEvent.mock.calls[0][0].details).toEqual({ before: true, after: false, login: 'banned', doors_open_at: [] })
  })
  it('…and on the UniFi 502 path (reactivated, door sync failed)', async () => {
    use(makeDb({ profile: { ...DOOR_PROFILE, active: false, unifi_door_access: false, profile_locations: [{ ...DOOR_PROFILE.profile_locations[0], unifi_door_access: false }] } }))
    const res = await PUT(put({ active: true, assignments: [{ location_id: LOC, role: 'staff', is_default: true, unifi_door_access: true, permissions: {} }] }), props)
    expect(res.status).toBe(502)
    expect(logAuditEvent.mock.calls.map(([e]) => e.action)).toEqual(['profile.reactivated'])
  })
  it('exactly ONE active audit row on the ordinary success path (not one early and one late)', async () => {
    use(makeDb())
    await PUT(put({ active: false }), props)
    expect(logAuditEvent.mock.calls.map(([e]) => e.action).filter((a) => a.startsWith('profile.'))).toEqual(['profile.deactivated'])
  })
  it('no audit row when the write did NOT land', async () => {
    use(makeDb({ writeError: { message: 'Cannot deactivate the last active master' } }))
    await PUT(put({ active: false }), props)
    expect(logAuditEvent).not.toHaveBeenCalled()
  })
})
