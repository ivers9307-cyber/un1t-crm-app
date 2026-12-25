// STAFF-PAGE-GATE.1 — the staff editor must establish that this PERSON is
// the caller's to see, before it reads anything about them.
//
// The defect: the page gated on the caller's ACTIVE-location role ("you are
// an owner somewhere") and then read the target profile with the
// SERVICE-ROLE client, which bypasses RLS. Nothing scoped that read, so any
// owner-role user could open /settings/staff/<any profile id> and receive
// the full profiles row plus EVERY profile_locations assignment — including
// staff in another organisation. Personal data, so the refusal must land
// BEFORE the profile is read, not after.
//
// The rule under test: the target must work somewhere the caller OWNS
// (master unrestricted; a profile assigned nowhere is open to any owner, so
// removing someone's last assignment cannot lock every owner out).
//
// `@/lib/auth` is only PARTIALLY mocked — getCurrentUser is a stub, the
// guards are real. next/navigation throws the way production does.

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('next/navigation', () => ({
  redirect: vi.fn((url) => {
    const err = new Error(`NEXT_REDIRECT:${url}`)
    err.digest = `NEXT_REDIRECT;${url}`
    throw err
  }),
  notFound: vi.fn(() => {
    const err = new Error('NEXT_NOT_FOUND')
    err.digest = 'NEXT_NOT_FOUND'
    throw err
  }),
}))

vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal()),
  getCurrentUser: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))

import EditStaffPage from './page.js'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { notFound, redirect } from 'next/navigation'

const LOC_MINE = 'a0000000-0000-0000-0000-000000000001'
const LOC_THEIRS = 'b0000000-0000-0000-0000-000000000002' // another org's studio
const TARGET = 'c0000000-0000-0000-0000-000000000003'

// Records which tables were read, so "never read the person" is an
// assertion rather than an assumption.
function makeDb({ targetLocationIds = [LOC_THEIRS], locError = null, locationRows = [], locationsError = null, failing = null } = {}) {
  const touched = []
  const from = (table) => {
    touched.push(table)
    if (table === 'profile_locations') {
      return {
        select: () => ({
          eq: () => Promise.resolve({
            data: locError ? null : targetLocationIds.map(location_id => ({ location_id })),
            error: locError,
          }),
        }),
      }
    }
    if (table === 'profiles') {
      return {
        select: () => ({
          eq: () => ({
            single: () => Promise.resolve({
              data: {
                id: TARGET, role: 'staff', name: 'Someone Else',
                email: 'someone@example.com',
                profile_locations: targetLocationIds.map(location_id => ({ location_id, role: 'staff' })),
              },
            }),
          }),
        }),
      }
    }
    // locations / location_role_permissions / profile_organizations
    const chain = {}
    for (const op of ['select', 'eq', 'order', 'in']) chain[op] = () => chain
    chain.maybeSingle = () => Promise.resolve({ data: null, error: null })
    chain.then = (res) => Promise.resolve(
      table === 'locations'
        ? { data: locationsError ? null : locationRows, error: locationsError }
        : table === failing ? { data: null, error: { message: 'timeout' } } : { data: [] },
    ).then(res)
    return chain
  }
  return { touched, from }
}

const user = ({ role, isMaster = false, rolesByLocation }) => ({
  id: 'u1', role, isMaster, rolesByLocation,
  locations: Object.keys(rolesByLocation || {}).map(id => ({ id })),
  activeLocation: { id: LOC_MINE },
})

const call = () => EditStaffPage({ params: Promise.resolve({ id: TARGET }) })

describe('/settings/staff/[id] — the target must be the caller’s to see', () => {
  let db
  beforeEach(() => {
    vi.clearAllMocks()
    db = makeDb()
    createServerClient.mockReturnValue(db)
  })

  it('refuses a profile who works only at a studio the caller does not own, without reading them', async () => {
    // The exploit: a real owner, guessing another org's profile id.
    getCurrentUser.mockResolvedValue(user({ role: 'owner', rolesByLocation: { [LOC_MINE]: 'owner' } }))

    await expect(call()).rejects.toThrow('NEXT_NOT_FOUND')

    expect(notFound).toHaveBeenCalled()
    // 404, never a redirect — profile ids must not be enumerable.
    expect(redirect).not.toHaveBeenCalled()
    // The whole point: the person's record was never read.
    expect(db.touched).not.toContain('profiles')
    expect(db.touched).toEqual(['profile_locations'])
  })

  it('allows an owner when the target works at a studio they own', async () => {
    db = makeDb({ targetLocationIds: [LOC_MINE, LOC_THEIRS] })
    createServerClient.mockReturnValue(db)
    getCurrentUser.mockResolvedValue(user({ role: 'owner', rolesByLocation: { [LOC_MINE]: 'owner' } }))

    await call()

    expect(notFound).not.toHaveBeenCalled()
    expect(db.touched).toContain('profiles')
  })

  it('allows a master unrestricted — and asks profile_locations nothing first', async () => {
    getCurrentUser.mockResolvedValue(user({ role: 'master', isMaster: true, rolesByLocation: {} }))

    await call()

    expect(notFound).not.toHaveBeenCalled()
    expect(db.touched).toContain('profiles')
    expect(db.touched).not.toContain('profile_locations')
  })

  it('refuses a profile assigned NOWHERE — the PUT refuses it too, so the form would be a lie', async () => {
    // STAFF-EDIT-RULE.1 reversed this: assertOwnerAssignmentScope has
    // always 403'd an owner's PUT when there is no overlap, zero
    // assignments included, so opening the editor only offered a form the
    // server rejects. Master still reaches it (covered above).
    db = makeDb({ targetLocationIds: [] })
    createServerClient.mockReturnValue(db)
    getCurrentUser.mockResolvedValue(user({ role: 'owner', rolesByLocation: { [LOC_MINE]: 'owner' } }))

    await expect(call()).rejects.toThrow('NEXT_NOT_FOUND')
    expect(db.touched).not.toContain('profiles')
  })

  it('treats an unreadable assignment list as refusal, not permission', async () => {
    db = makeDb({ locError: { message: 'boom' } })
    createServerClient.mockReturnValue(db)
    getCurrentUser.mockResolvedValue(user({ role: 'owner', rolesByLocation: { [LOC_MINE]: 'owner' } }))

    await expect(call()).rejects.toThrow('NEXT_NOT_FOUND')
    expect(db.touched).not.toContain('profiles')
  })

  it('refuses an owner-role caller who owns no location at all, before any query', async () => {
    getCurrentUser.mockResolvedValue(user({ role: 'owner', rolesByLocation: { [LOC_MINE]: 'manager' } }))

    // PAGEGATES.1 — the entry gate now reads rolesByLocation ("owner
    // somewhere"), so this caller is bounced there, with the same answer for
    // every id (nothing to enumerate), instead of one step later.
    await expect(call()).rejects.toThrow(/^NEXT_REDIRECT:\/$/)
    expect(db.touched).toEqual([])
  })

  // PAGEGATES.1 — the entry gate was user.role (the ACTIVE studio's). PUT and
  // DELETE /api/staff/[id] pre-check "owner somewhere" and then judge the
  // target's studios, so an owner at the target's studio whose active studio
  // is one where they are a manager was bounced from a record the routes let
  // them edit.
  it('opens for an owner at the target\'s studio whose ACTIVE studio is one where they are a manager (main: redirected)', async () => {
    db = makeDb({ targetLocationIds: [LOC_THEIRS] })
    createServerClient.mockReturnValue(db)
    getCurrentUser.mockResolvedValue(user({ role: 'manager', rolesByLocation: { [LOC_MINE]: 'manager', [LOC_THEIRS]: 'owner' } }))

    await call()

    expect(notFound).not.toHaveBeenCalled()
    expect(redirect).not.toHaveBeenCalled()
    expect(db.touched).toContain('profiles')
  })

  it('still bounces a non-owner outright', async () => {
    getCurrentUser.mockResolvedValue(user({ role: 'staff', rolesByLocation: { [LOC_MINE]: 'staff' } }))

    await expect(call()).rejects.toThrow(/^NEXT_REDIRECT:\/$/)
    expect(db.touched).toEqual([])
  })
})

// STAFFFORMSETTINGS.1 — StaffForm is a client component. The page read every
// active studio with select('*') and passed the rows (credentials masked by
// SECFIX.3a) to it, so each studio's settings (the customer agent's test
// phone numbers, every integration's config) went into the editor's HTML.
// The prop is now the identity + a server-computed unifi_configured.
describe('/settings/staff/[id] — STAFFFORMSETTINGS.1: StaffForm gets identity + unifi_configured, never settings', () => {
  function findElement(node, name) {
    if (!node || typeof node !== 'object') return null
    if (Array.isArray(node)) {
      for (const n of node) { const f = findElement(n, name); if (f) return f }
      return null
    }
    const t = node.type
    if (t && (t.name === name || t.displayName === name)) return node
    return findElement(node.props?.children, name)
  }

  it('hands StaffForm no settings, no test phone and no credential, and a UniFi boolean', async () => {
    const db = makeDb({
      locationRows: [
        {
          id: LOC_MINE, name: 'Mine', slug: 'mine', features: {}, sensibo_api_key: 'SYNTH-S', thinq_pat: 'SYNTH-T',
          settings: {
            glofox: { api_key: 'SYNTH-GK' },
            unifi: { host: 'https://unifi.example.test', api_token: 'SYNTH-UT', staff_policy_id: 'p1', manager_policy_id: 'p2' },
            customer_agent: { enabled: true, test_phones: ['+353000000000'] },
          },
        },
        { id: LOC_THEIRS, name: 'Theirs', slug: 'theirs', features: {}, settings: { unifi: { host: 'https://u2.example.test' } } },
      ],
    })
    createServerClient.mockReturnValue(db)
    getCurrentUser.mockResolvedValue(user({ role: 'master', isMaster: true, rolesByLocation: {} }))

    const el = findElement(await call(), 'StaffForm')
    expect(el).toBeTruthy()
    const [mine, theirs] = el.props.locations
    expect(mine).not.toHaveProperty('settings')
    expect(mine).toMatchObject({ id: LOC_MINE, name: 'Mine', unifi_configured: true })
    expect(theirs.unifi_configured).toBe(false)
    // ACALLOWLISTGATE.1 — the AC allowlist's gate: Mine holds a Sensibo key
    // (read on the server; the no-SYNTH- line below proves it never crosses),
    // Theirs holds no AC credential.
    expect(mine.ac_configured).toBe(true)
    expect(theirs.ac_configured).toBe(false)
    expect(JSON.stringify(el.props.locations)).not.toMatch(/SYNTH-|\+353000000000|test_phones/)
    expect(el.props.callerOwnerLocationIds).toEqual([LOC_MINE, LOC_THEIRS])
    expect(el.props.locationsLoadFailed).toBe(false)
  })

  // Review N1: the helper's error used to be discarded, so a failed read
  // looked like "no studios". The form still renders (never louder), and is
  // told the read failed so it can say so.
  it('a failed studios read still renders StaffForm, flagged', async () => {
    createServerClient.mockReturnValue(makeDb({ locationsError: { code: '57014', message: 'statement timeout' } }))
    getCurrentUser.mockResolvedValue(user({ role: 'master', isMaster: true, rolesByLocation: {} }))

    const el = findElement(await call(), 'StaffForm')
    expect(el).toBeTruthy()
    expect(el.props.locations).toEqual([])
    expect(el.props.locationsLoadFailed).toBe(true)
  })

  // LOOK.7.3: a read that failed is never handed on as "none".
  it.each([
    ['location_role_permissions', { roleTemplatesLoadFailed: true, orgAdminLoadFailed: false }],
    ['organizations', { roleTemplatesLoadFailed: false, orgAdminLoadFailed: true }],
    ['profile_organizations', { roleTemplatesLoadFailed: false, orgAdminLoadFailed: true }],
    [null, { roleTemplatesLoadFailed: false, orgAdminLoadFailed: false }],
  ])('a failed read of %s is flagged', async (failing, flags) => {
    createServerClient.mockReturnValue(makeDb({ failing }))
    getCurrentUser.mockResolvedValue(user({ role: 'master', isMaster: true, rolesByLocation: {} }))
    expect(findElement(await call(), 'StaffForm').props).toMatchObject(flags)
  })
})
