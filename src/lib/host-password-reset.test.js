// HOSTSETUP.1 — who the host "Forgot password?" form sends a link to: a login
// that is a host login today, and nobody else.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('./log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('./tenant-host', () => ({ resolveCustomerBaseUrl: vi.fn(async () => 'https://tenant.example.test') }))
vi.mock('./host-portal-access-email', () => ({ sendHostPortalAccessEmail: vi.fn(async () => ({})) }))

const { logError, logWarn } = await import('./log')
const { resolveCustomerBaseUrl } = await import('./tenant-host')
const { sendHostPortalAccessEmail } = await import('./host-portal-access-email')
const { sendHostPasswordReset, resetEmailFingerprint, HOST_RESET_PATH } = await import('./host-password-reset.js')

const ORG = '00000000-0000-4000-8000-00000000000a'
const ANCHOR = '00000000-0000-4000-8000-0000000000b1'
const HOST = '00000000-0000-4000-8000-0000000000c1'
const HOST2 = '00000000-0000-4000-8000-0000000000c2'
const U_HOST = '00000000-0000-4000-8000-0000000000f1'
const U_STAFF = '00000000-0000-4000-8000-0000000000f2'
const U_OTHER = '00000000-0000-4000-8000-0000000000f3'
const LINK = 'https://auth.example.test/verify?token=SECRET-TOKEN&type=recovery'

let db
let authUsers
function makeDb({ links, profiles = [], errors } = {}) {
  const fake = createFakeDb({
    tables: {
      event_hosts: [
        { id: HOST, organization_id: ORG, name: 'A host', anchor_location_id: ANCHOR },
        { id: HOST2, organization_id: ORG, name: 'Another host', anchor_location_id: null },
      ],
      host_users: links ?? [
        { id: '00000000-0000-4000-8000-0000000000e1', host_id: HOST, auth_user_id: U_HOST, email: 'host@example.test', created_at: '2026-10-01T00:00:00Z' },
        { id: '00000000-0000-4000-8000-0000000000e2', host_id: HOST2, auth_user_id: U_STAFF, email: 'staff@example.test', created_at: '2026-10-02T00:00:00Z' },
      ],
      profiles,
    },
    errors,
  })
  fake.auth = {
    admin: {
      getUserById: vi.fn(async (id) => (authUsers[id] ? { data: { user: authUsers[id] }, error: null } : { data: { user: null }, error: { message: 'User not found' } })),
      generateLink: vi.fn(async () => ({ data: { properties: { action_link: LINK } }, error: null })),
    },
  }
  return fake
}

beforeEach(() => {
  vi.clearAllMocks()
  authUsers = {
    [U_HOST]: { id: U_HOST, email: 'host@example.test' },
    [U_STAFF]: { id: U_STAFF, email: 'staff@example.test' },
    [U_OTHER]: { id: U_OTHER, email: 'someone-else@example.test' },
  }
  db = makeDb()
})

describe('sendHostPasswordReset', () => {
  it('sends a host login the set-password email, to the address Supabase holds, landing on the host page', async () => {
    expect(await sendHostPasswordReset(db, '  Host@Example.test ')).toBe('sent')
    expect(db.auth.admin.generateLink).toHaveBeenCalledWith({
      type: 'recovery', email: 'host@example.test', options: { redirectTo: `https://tenant.example.test${HOST_RESET_PATH}` },
    })
    expect(resolveCustomerBaseUrl).toHaveBeenCalledWith(db, ANCHOR)
    expect(sendHostPortalAccessEmail).toHaveBeenCalledTimes(1)
    expect(sendHostPortalAccessEmail).toHaveBeenCalledWith({ db, host: expect.objectContaining({ id: HOST }), to: 'host@example.test', url: LINK })
  })

  it('an address nobody has gets nothing', async () => {
    expect(await sendHostPasswordReset(db, 'nobody@example.test')).toBe('unknown')
    expect(db.auth.admin.generateLink).not.toHaveBeenCalled()
    expect(sendHostPortalAccessEmail).not.toHaveBeenCalled()
  })

  it('a login staff removed from the host (no host_users row) gets nothing', async () => {
    db = makeDb({ links: [] })
    expect(await sendHostPasswordReset(db, 'host@example.test')).toBe('unknown')
    expect(db.auth.admin.generateLink).not.toHaveBeenCalled()
  })

  it('a row whose login no longer exists at Supabase gets nothing', async () => {
    delete authUsers[U_HOST]
    expect(await sendHostPasswordReset(db, 'host@example.test')).toBe('unknown')
    expect(sendHostPortalAccessEmail).not.toHaveBeenCalled()
  })

  it('a login that could not be read is logged, without the address, so an auth outage shows', async () => {
    db.auth.admin.getUserById.mockResolvedValueOnce({ data: { user: null }, error: { message: 'auth service unavailable' } })
    expect(await sendHostPasswordReset(db, 'host@example.test')).toBe('unknown')
    expect(logWarn).toHaveBeenCalledWith('host-password-reset', 'login could not be read', { hostId: HOST, err: 'auth service unavailable' })
    expect(JSON.stringify(logWarn.mock.calls)).not.toContain('example.test')
    expect(sendHostPortalAccessEmail).not.toHaveBeenCalled()
  })

  it('a banned login gets nothing', async () => {
    authUsers[U_HOST].banned_until = new Date(Date.now() + 86_400_000).toISOString()
    expect(await sendHostPasswordReset(db, 'host@example.test')).toBe('unknown')
    expect(db.auth.admin.generateLink).not.toHaveBeenCalled()
  })

  it('a stale copy of the address on host_users never sends a link to someone else’s login', async () => {
    // The row says host@example.test but that login's address has changed.
    authUsers[U_HOST].email = 'moved@example.test'
    expect(await sendHostPasswordReset(db, 'host@example.test')).toBe('unknown')
    expect(db.auth.admin.generateLink).not.toHaveBeenCalled()
  })

  it('a staff login linked to a host is not reset from the host door', async () => {
    db = makeDb({ profiles: [{ id: U_STAFF }] })
    expect(await sendHostPasswordReset(db, 'staff@example.test')).toBe('staff')
    expect(db.auth.admin.generateLink).not.toHaveBeenCalled()
    expect(sendHostPortalAccessEmail).not.toHaveBeenCalled()
  })

  it('a wildcard in the address matches nothing but itself', async () => {
    expect(await sendHostPasswordReset(db, '%@example.test')).toBe('unknown')
    expect(await sendHostPasswordReset(db, 'h_st@example.test')).toBe('unknown')
    expect(db.auth.admin.getUserById).not.toHaveBeenCalled()
  })

  it('never throws, and a failure logs neither the address nor the link', async () => {
    sendHostPortalAccessEmail.mockRejectedValueOnce(new Error('postmark down'))
    expect(await sendHostPasswordReset(db, 'host@example.test')).toBe('failed')
    db = makeDb({ errors: { host_users: { select: { message: 'boom' } } } })
    expect(await sendHostPasswordReset(db, 'host@example.test')).toBe('failed')
    const logged = JSON.stringify(logError.mock.calls)
    expect(logError).toHaveBeenCalledTimes(2)
    expect(logged).not.toContain('host@example.test')
    expect(logged).not.toContain('SECRET-TOKEN')
  })

  it('a link that did not come back sends no email', async () => {
    db.auth.admin.generateLink.mockResolvedValueOnce({ data: { properties: {} }, error: null })
    expect(await sendHostPasswordReset(db, 'host@example.test')).toBe('failed')
    expect(sendHostPortalAccessEmail).not.toHaveBeenCalled()
  })
})

describe('resetEmailFingerprint', () => {
  it('is the same for one address however it is typed, and never contains it', () => {
    const a = resetEmailFingerprint('Host@Example.test ')
    expect(a).toBe(resetEmailFingerprint('host@example.test'))
    expect(a).not.toContain('host')
    expect(a).not.toBe(resetEmailFingerprint('other@example.test'))
  })
})
