// Tests for POST /api/staff (staff create / invite)
//
// Coverage:
//   - 401 when no user
//   - 403 when caller is neither master nor owner at the active location
//   - happy path: createUser is called with the invitee's email and
//     metadata carrying BOTH full_name and the positive `invited_for: 'staff'`
//     marker (Phase 0a of the Repset merge program — the DB trigger
//     handle_new_user() will soon REQUIRE this marker to mint a staff
//     profile; the route must stamp it before that migration ships)
//   - 409 when auth reports the user already exists

import { describe, it, expect, vi, beforeEach } from 'vitest'

// ROLESWEEP.1c — the REAL per-location role helpers (pure: role-at-location).
vi.mock('@/lib/auth', async () => ({
  ...(await vi.importActual('@/lib/role-at-location')),
  getCurrentUser: vi.fn(),
  getUserLocationIds: (u) => (u?.locations || []).map((l) => l.id),
  // ROSTER-FIX.6c — a spy, not a re-implementation: what matters here is that
  // the route CONSULTS the shared guard for a caller-supplied location and
  // returns its refusal untouched. The guard's own rules are pinned in
  // src/lib/auth.test.js.
  assertLocationAccess: vi.fn(() => null),
}))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/staff', () => ({ listStaffForUser: vi.fn() }))
vi.mock('@/lib/profile-compensation', () => ({ upsertCompensationForProfile: vi.fn(async () => ({})) }))
vi.mock('@/lib/staff-welcome', () => ({ sendStaffWelcome: vi.fn(async () => ({ sent: true })) }))
vi.mock('@/lib/staff-write', () => ({
  sparsifyAssignmentPermissions: vi.fn(({ assignments }) =>
    Promise.resolve(assignments.map((a) => ({ ...a, permissions: {} })))
  ),
}))

import { POST, GET } from './route.js'
import { getCurrentUser, assertLocationAccess } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { sendStaffWelcome } from '@/lib/staff-welcome'
import { STAFF_MANAGED_SELECT } from '@/lib/staff-fields'

const LOC = 'a0000000-0000-0000-0000-000000000001'

function mockDb({ inviteError, profileUpdate, clearError, finalProfile } = {}) {
  const linkInserts = []
  const profileUpdates = []
  const createUser = vi.fn((_attrs) =>
    Promise.resolve(inviteError
      ? { data: null, error: inviteError }
      : { data: { user: { id: 'new-user-id' } }, error: null }
    )
  )
  const db = {
    auth: { admin: { createUser } },
    from: vi.fn((table) => {
      if (table === 'profiles') {
        return {
          // BAREWRITE.1 — the route refuses to report success on a
          // role/permission write it cannot confirm, so the stub models
          // PostgREST's real contract: `.select()` after an UPDATE returns the
          // rows it actually touched, and an UPDATE that matches nothing
          // returns NO error and an EMPTY array.
          update: vi.fn((u) => (profileUpdates.push(u), {
            eq: vi.fn(() => ({
              select: vi.fn(() => Promise.resolve(profileUpdate || { error: null, data: [{ id: 'new-user-id' }] })),
            })),
          })),
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              single: vi.fn(() => Promise.resolve({
                data: finalProfile || { id: 'new-user-id', full_name: 'New Coach', profile_locations: [] },
                error: null,
              })),
            })),
          })),
        }
      }
      if (table === 'profile_locations') {
        return {
          delete: vi.fn(() => ({ eq: vi.fn(() => Promise.resolve({ error: clearError ? { message: clearError } : null })) })),
          insert: vi.fn((rows) => { linkInserts.push(...[].concat(rows)); return Promise.resolve({ error: null }) }),
        }
      }
      throw new Error(`unexpected table ${table}`)
    }),
  }
  return { db, createUser, profileUpdates, linkInserts }
}

const postReq = (body) => new Request('http://localhost/api/staff', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

const ownerUser = {
  id: 'caller-1',
  isMaster: false,
  role: 'owner',
  rolesByLocation: { [LOC]: 'owner' },
  locations: [{ id: LOC }],
}

beforeEach(() => vi.clearAllMocks())

describe('POST /api/staff', () => {
  it('401 when not authenticated', async () => {
    getCurrentUser.mockResolvedValue(null)
    const res = await POST(postReq({ email: 'new@example.com', full_name: 'New Coach' }))
    expect(res.status).toBe(401)
  })

  it('403 when caller is neither master nor owner', async () => {
    getCurrentUser.mockResolvedValue({ isMaster: false, role: 'manager', locations: [{ id: LOC }] })
    const res = await POST(postReq({ email: 'new@example.com', full_name: 'New Coach' }))
    expect(res.status).toBe(403)
  })

  it('ONBOARD.1 — never records a door as on: nothing here gives one', async () => {
    getCurrentUser.mockResolvedValue(ownerUser)
    const { db, linkInserts } = mockDb()
    createServerClient.mockReturnValue(db)
    const res = await POST(postReq({
      email: 'new@example.com', full_name: 'New Coach',
      assignments: [{ location_id: LOC, role: 'staff', unifi_door_access: true }],
    }))
    expect(res.status).toBe(201)
    expect(linkInserts).toHaveLength(1)
    expect(linkInserts[0].unifi_door_access).toBe(false)
  })

  it('invites with full_name AND the invited_for staff marker in metadata', async () => {
    getCurrentUser.mockResolvedValue(ownerUser)
    const { db, createUser } = mockDb()
    createServerClient.mockReturnValue(db)

    const res = await POST(postReq({
      email: 'new@example.com',
      full_name: 'New Coach',
      assignments: [{ location_id: LOC, role: 'staff' }],
    }))

    expect(res.status).toBe(201)
    expect(createUser).toHaveBeenCalledTimes(1)
    const [attrs] = createUser.mock.calls[0]
    expect(attrs).toMatchObject({ email: 'new@example.com', email_confirm: true })
    expect(attrs).not.toHaveProperty('password')
    // Phase 0a marker: handle_new_user() will require a positive
    // invited_for='staff' stamp to mint a staff profile. full_name must
    // survive alongside it.
    expect(attrs.user_metadata).toEqual({ full_name: 'New Coach', invited_for: 'staff' })
  })

  it('ONBOARD.3 — sends the welcome email last, for their main studio, replying to whoever added them', async () => {
    getCurrentUser.mockResolvedValue({ ...ownerUser, email: 'boss@example.test' })
    const { db, linkInserts } = mockDb()
    createServerClient.mockReturnValue(db)
    sendStaffWelcome.mockImplementationOnce(async () => { expect(linkInserts).toHaveLength(1); return { sent: false } })
    const res = await POST(postReq({
      email: 'new@example.com', full_name: 'New Coach', employment_type: 'fte', employment_start_date: '2027-03-08',
      assignments: [{ location_id: LOC, role: 'staff', position: 'coach' }],
    }))
    // A failed email never undoes the person: the Setup list says so.
    expect(res.status).toBe(201)
    expect((await res.json()).warning).toBeUndefined()
    expect(sendStaffWelcome).toHaveBeenCalledWith(expect.objectContaining({
      person: expect.objectContaining({ id: 'new-user-id', email: 'new@example.com', employment_type: 'fte' }),
      link: expect.objectContaining({ location_id: LOC, position: 'coach' }), start: '2027-03-08', replyTo: 'boss@example.test',
    }))
  })

  it('ONBOARD.3 — with no studio they are on no list, so a failed email is said here', async () => {
    getCurrentUser.mockResolvedValue(ownerUser)
    createServerClient.mockReturnValue(mockDb().db)
    sendStaffWelcome.mockResolvedValueOnce({ sent: false })
    const res = await POST(postReq({ email: 'new@example.com', full_name: 'New Coach' }))
    expect((await res.json()).warning).toMatch(/welcome email could not be sent/)
  })

  // PINSCOPE.1 (mig 772) — the trigger mints an INACTIVE 'staff' profile and
  // never reads role or permissions from the caller-written metadata; this
  // route's checked update is what activates the account and sets its role.
  it('activates the trigger-minted profile and sets its role in one update, sending no role in metadata', async () => {
    getCurrentUser.mockResolvedValue(ownerUser)
    const { db, createUser, profileUpdates } = mockDb()
    createServerClient.mockReturnValue(db)

    const res = await POST(postReq({
      email: 'new@example.com',
      full_name: 'New Coach',
      assignments: [{ location_id: LOC, role: 'manager' }],
    }))

    expect(res.status).toBe(201)
    expect(profileUpdates[0]).toMatchObject({ role: 'manager', active: true })
    const [{ user_metadata: meta }] = createUser.mock.calls[0]
    expect(meta).not.toHaveProperty('role')
    expect(meta).not.toHaveProperty('permissions')
  })

  it('409 with user_exists code when auth says the email is taken', async () => {
    getCurrentUser.mockResolvedValue(ownerUser)
    const { db } = mockDb({ inviteError: { message: 'A user with this email address has already been registered' } })
    createServerClient.mockReturnValue(db)

    const res = await POST(postReq({ email: 'dupe@example.com', full_name: 'Dupe' }))
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.code).toBe('user_exists')
  })
})

// ── BAREWRITE.1 — the staff-create privilege writes ──────────────────────────
// `await db.from('profiles').update(updates).eq('id', newUserId)` was a BARE
// await. supabase-js resolves with { data, error } rather than throwing, so a
// failed update produced a resolved promise and the route answered 201 with a
// staff member who had been created with the DEFAULT role instead of the
// requested role, permissions and compensation — a quiet privilege
// mis-assignment. The adjacent profile_locations INSERT was already
// error-checked, which is why a total failure surfaced while a partial one did
// not. A zero-row UPDATE counts as a failure here: the row must exist, and
// PostgREST reports no error for a match of nothing.
describe('POST /api/staff — unchecked write regressions', () => {
  it('refuses to report success when the role/permission update errors', async () => {
    getCurrentUser.mockResolvedValue(ownerUser)
    const { db } = mockDb({ profileUpdate: { error: { message: 'permission denied' }, data: null } })
    createServerClient.mockReturnValue(db)

    const res = await POST(postReq({
      email: 'new@example.com', full_name: 'New Coach',
      assignments: [{ location_id: LOC, role: 'owner' }],
    }))

    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error).toMatch(/permission denied/)
  })

  it('refuses to report success when the role update matches ZERO rows (no error)', async () => {
    getCurrentUser.mockResolvedValue(ownerUser)
    const { db } = mockDb({ profileUpdate: { error: null, data: [] } })
    createServerClient.mockReturnValue(db)

    const res = await POST(postReq({
      email: 'new@example.com', full_name: 'New Coach',
      assignments: [{ location_id: LOC, role: 'owner' }],
    }))

    expect(res.status).toBe(500)
    expect((await res.json()).error).toMatch(/profile row not found/)
  })

  it('refuses to report success when the default-access clear fails', async () => {
    getCurrentUser.mockResolvedValue(ownerUser)
    const { db } = mockDb({ clearError: 'deadlock detected' })
    createServerClient.mockReturnValue(db)

    const res = await POST(postReq({
      email: 'new@example.com', full_name: 'New Coach',
      assignments: [{ location_id: LOC, role: 'staff' }],
    }))

    expect(res.status).toBe(500)
    expect((await res.json()).error).toMatch(/deadlock detected/)
  })
})

// ROSTER-FIX.2 — the roster coach picker asks for the pay-free shape; the
// route must forward that choice rather than falling back to the admin
// select. The shape itself is pinned in src/lib/staff.test.js.
describe('GET /api/staff — ?fields=picker', () => {
  it('forwards fields=picker to the read service for a master caller', async () => {
    const { listStaffForUser } = await import('@/lib/staff')
    listStaffForUser.mockResolvedValue({ ok: true, data: [] })
    getCurrentUser.mockResolvedValue({ id: 'u', role: 'master', locations: [{ id: LOC }] })
    createServerClient.mockReturnValue({})
    const res = await GET({ url: 'http://x/api/staff?fields=picker', headers: { get: () => '' } })
    expect(res.status).toBe(200)
    expect(listStaffForUser).toHaveBeenCalledWith(expect.objectContaining({ fields: 'picker' }))
  })

  it('passes fields=null for a plain list', async () => {
    const { listStaffForUser } = await import('@/lib/staff')
    listStaffForUser.mockResolvedValue({ ok: true, data: [] })
    getCurrentUser.mockResolvedValue({ id: 'u', role: 'master', locations: [{ id: LOC }] })
    createServerClient.mockReturnValue({})
    await GET({ url: 'http://x/api/staff', headers: { get: () => '' } })
    expect(listStaffForUser).toHaveBeenCalledWith(expect.objectContaining({ fields: null }))
  })
})

// ROSTER-FIX.6c — `?location_id=` was accepted and IGNORED. listStaffForUser
// scopes to every location the caller holds, so a manager at two studios asking
// for one studio's coaches was handed both studios' — and the roster's
// colleague picker had been sending the param all along. The narrowing itself
// (only that location's staff come back) is pinned against the real link query
// in src/lib/staff.test.js; what belongs here is that the route validates the
// param, guards it, and hands it on.
describe('GET /api/staff — ?location_id=', () => {
  const OTHER = 'a0000000-0000-0000-0000-000000000002'

  beforeEach(() => {
    getCurrentUser.mockResolvedValue({ id: 'u', role: 'manager', locations: [{ id: LOC }, { id: OTHER }] })
    createServerClient.mockReturnValue({})
  })

  it('scopes the read to the requested location', async () => {
    const { listStaffForUser } = await import('@/lib/staff')
    listStaffForUser.mockResolvedValue({ ok: true, data: [] })
    const res = await GET({ url: `http://x/api/staff?location_id=${LOC}`, headers: { get: () => '' } })
    expect(res.status).toBe(200)
    expect(listStaffForUser).toHaveBeenCalledWith(expect.objectContaining({ locationId: LOC }))
    expect(assertLocationAccess).toHaveBeenCalledWith(expect.anything(), LOC)
  })

  it('carries the picker shape and the location together, the way the picker asks', async () => {
    const { listStaffForUser } = await import('@/lib/staff')
    listStaffForUser.mockResolvedValue({ ok: true, data: [] })
    await GET({ url: `http://x/api/staff?location_id=${LOC}&fields=picker`, headers: { get: () => '' } })
    expect(listStaffForUser).toHaveBeenCalledWith(
      expect.objectContaining({ locationId: LOC, fields: 'picker' })
    )
  })

  it('is unchanged when the param is absent: every location, no guard call', async () => {
    const { listStaffForUser } = await import('@/lib/staff')
    listStaffForUser.mockResolvedValue({ ok: true, data: [] })
    const res = await GET({ url: 'http://x/api/staff', headers: { get: () => '' } })
    expect(res.status).toBe(200)
    expect(listStaffForUser).toHaveBeenCalledWith(expect.objectContaining({ locationId: null }))
    expect(assertLocationAccess).not.toHaveBeenCalled()
  })

  it('403s a location the caller cannot access, before any read', async () => {
    const { listStaffForUser } = await import('@/lib/staff')
    listStaffForUser.mockResolvedValue({ ok: true, data: [] })
    assertLocationAccess.mockReturnValueOnce(
      new Response(JSON.stringify({ success: false, error: 'Forbidden' }), { status: 403 })
    )
    const res = await GET({
      url: 'http://x/api/staff?location_id=b0000000-0000-0000-0000-000000000009',
      headers: { get: () => '' },
    })
    expect(res.status).toBe(403)
    expect(listStaffForUser).not.toHaveBeenCalled()
  })

  it('400s a malformed location_id without asking the guard', async () => {
    const { listStaffForUser } = await import('@/lib/staff')
    listStaffForUser.mockResolvedValue({ ok: true, data: [] })
    const res = await GET({ url: 'http://x/api/staff?location_id=not-a-uuid', headers: { get: () => '' } })
    expect(res.status).toBe(400)
    expect(assertLocationAccess).not.toHaveBeenCalled()
    expect(listStaffForUser).not.toHaveBeenCalled()
  })
})

// CONTRACTVIS.1 — the picker's opt-in. The read service decides per row who
// may see a contract; the route only forwards the ask, and only with the picker.
describe('GET /api/staff — ?include=contract', () => {
  beforeEach(() => {
    getCurrentUser.mockResolvedValue({ id: 'u', role: 'manager', locations: [{ id: LOC }] })
    createServerClient.mockReturnValue({})
  })

  it('forwards the opt-in with the picker shape', async () => {
    const { listStaffForUser } = await import('@/lib/staff')
    listStaffForUser.mockResolvedValue({ ok: true, data: [] })
    await GET({ url: 'http://x/api/staff?fields=picker&include=contract', headers: { get: () => '' } })
    expect(listStaffForUser).toHaveBeenLastCalledWith(expect.objectContaining({ fields: 'picker', includeContract: true }))
  })

  it('ignores it without fields=picker', async () => {
    const { listStaffForUser } = await import('@/lib/staff')
    listStaffForUser.mockResolvedValue({ ok: true, data: [] })
    await GET({ url: 'http://x/api/staff?include=contract', headers: { get: () => '' } })
    expect(listStaffForUser).toHaveBeenLastCalledWith(expect.objectContaining({ fields: null, includeContract: false }))
  })

  it('is off by default', async () => {
    const { listStaffForUser } = await import('@/lib/staff')
    listStaffForUser.mockResolvedValue({ ok: true, data: [] })
    await GET({ url: 'http://x/api/staff?fields=picker', headers: { get: () => '' } })
    expect(listStaffForUser).toHaveBeenLastCalledWith(expect.objectContaining({ includeContract: false }))
  })
})

// SECFIX.3a — the create echo re-reads the new profile with
// profile_locations(*, locations(*)), so it used to hand the caller every
// stored credential on each assigned studio. The response is redacted.
describe('POST /api/staff — SECFIX.3a: the echo carries no location credential', () => {
  it('masks the embedded locations\' credentials in the 201 body', async () => {
    getCurrentUser.mockResolvedValue(ownerUser)
    const { db } = mockDb({
      finalProfile: {
        id: 'new-user-id', full_name: 'New Coach',
        pin_hash: 'SYNTH-PIN-HASH', unifi_user_id: 'SYNTH-UU', email_signature: 'SYNTH-SIG', auth_disposition: null,
        profile_locations: [{
          location_id: LOC, role: 'staff',
          locations: {
            id: LOC, name: 'Studio', sensibo_api_key: 'SYNTH-S', thinq_pat: 'SYNTH-T',
            settings: { glofox: { branch_id: 'b1', api_key: 'SYNTH-GK', api_token: 'SYNTH-GT', webhook_secret: 'SYNTH-GW' }, unifi: { api_token: 'SYNTH-UT' }, customer_agent: { test_phones: ['+353000000000'] } },
          },
        }],
      },
    })
    createServerClient.mockReturnValue(db)

    const res = await POST(postReq({ email: 'new@example.com', full_name: 'New Coach', assignments: [{ location_id: LOC, role: 'staff' }] }))

    expect(res.status).toBe(201)
    const body = await res.json()
    expect(JSON.stringify(body)).not.toMatch(/SYNTH-/)
    expect(body.data.profile_locations[0].locations.name).toBe('Studio')
    // STAFFPROFILEPICK.1 — the echo re-reads the named managed shape.
    const profileSelects = db.from.mock.results
      .map((r) => r.value)
      .filter((v) => v && typeof v.select === 'function' && v.select.mock)
      .flatMap((v) => v.select.mock.calls.map((c) => c[0]))
    expect(profileSelects).toContain(STAFF_MANAGED_SELECT)
    expect(body.data.id).toBe('new-user-id')
    expect(body.data.profile_locations[0].locations).not.toHaveProperty('settings')
    expect(JSON.stringify(body)).not.toMatch(/pin_hash|unifi_user_id|email_signature|auth_|test_phones|\+353000000000/)
  })
})
