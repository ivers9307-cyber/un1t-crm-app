// PINSCOPE.1 — POST /api/auth/set-pin: uniqueness is checked within the
// caller's organisations (never the estate), and POST is rate-limited per
// user so the refusal cannot be used to enumerate which PINs exist. The
// limiter is fail-closed here, the refusal is one generic line, and every
// refusal is written to the audit log without the PIN.

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/auth', () => ({ getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/rate-limit', async (orig) => {
  const actual = await orig()
  return { ...actual, checkRateLimit: vi.fn() }
})
vi.mock('@/lib/audit', () => ({ logAuditEvent: vi.fn(async () => ({ logged: true })) }))
vi.mock('@/lib/studio-pin', async (orig) => {
  const actual = await orig()
  return { ...actual, pinHoldersInOrgs: vi.fn() }
})

const { getCurrentUser } = await import('@/lib/auth')
const { createServerClient } = await import('@/lib/supabase')
const { checkRateLimit } = await import('@/lib/rate-limit')
const { checkRateLimit: realCheckRateLimit } = await vi.importActual('@/lib/rate-limit')
const { logAuditEvent } = await import('@/lib/audit')
const { pinHoldersInOrgs, hashPin } = await import('@/lib/studio-pin')
const { POST } = await import('./route.js')

const USER = {
  id: 'me',
  locations: [
    { id: 'loc-a1', organization_id: 'org-a' },
    { id: 'loc-a2', organization_id: 'org-a' },
  ],
  orgAdminOrgIds: ['org-c'],
}

const req = (pin) => new Request('http://test/api/auth/set-pin', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ pin }),
})

let updates
function mockDb() {
  updates = []
  return {
    from: vi.fn(() => ({
      update: vi.fn((u) => {
        updates.push(u)
        return { eq: vi.fn(() => Promise.resolve({ error: null })) }
      }),
    })),
  }
}

const allowed = { allowed: true, remaining: 9, resetAt: new Date(), retryAfterSec: 60 }

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentUser.mockResolvedValue(USER)
  createServerClient.mockReturnValue(mockDb())
  checkRateLimit.mockResolvedValue(allowed)
  pinHoldersInOrgs.mockResolvedValue([])
})

describe('POST /api/auth/set-pin', () => {
  it('401 when signed out', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await POST(req('1234'))).status).toBe(401)
  })

  it('429 once the per-user limit is spent, before any PIN is compared', async () => {
    checkRateLimit.mockResolvedValue({ allowed: false, remaining: 0, resetAt: new Date(), retryAfterSec: 120 })
    const res = await POST(req('1234'))
    expect(res.status).toBe(429)
    expect(checkRateLimit).toHaveBeenCalledWith(
      expect.anything(), 'set-pin:me', { max: 5, windowMs: 15 * 60_000, failClosed: true },
    )
    expect(pinHoldersInOrgs).not.toHaveBeenCalled()
    expect(updates).toEqual([])
  })

  it('429 once the per-user limit for the day is spent, before any PIN is compared', async () => {
    checkRateLimit.mockImplementation(async (_db, key) => (
      key === 'set-pin-day:me'
        ? { allowed: false, remaining: 0, resetAt: new Date(), retryAfterSec: 3600 }
        : allowed
    ))
    const res = await POST(req('1234'))
    expect(res.status).toBe(429)
    expect(checkRateLimit).toHaveBeenCalledWith(
      expect.anything(), 'set-pin-day:me', { max: 10, windowMs: 24 * 60 * 60_000, failClosed: true },
    )
    expect(pinHoldersInOrgs).not.toHaveBeenCalled()
    expect(updates).toEqual([])
  })

  it('refuses, comparing no PIN, when the limiter cannot be read', async () => {
    checkRateLimit.mockImplementation(realCheckRateLimit)
    const db = mockDb()
    db.rpc = vi.fn(async () => ({ data: null, error: { message: 'connection refused' } }))
    createServerClient.mockReturnValue(db)
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await POST(req('1234'))
    quiet.mockRestore()
    expect(res.status).toBe(429)
    expect(db.rpc).toHaveBeenCalledWith('rate_limit_hit', expect.objectContaining({ p_key: 'set-pin:me' }))
    expect(pinHoldersInOrgs).not.toHaveBeenCalled()
    expect(updates).toEqual([])
  })

  it("checks uniqueness against the caller's organisations only", async () => {
    await POST(req('1234'))
    const [{ orgIds }] = pinHoldersInOrgs.mock.calls[0]
    expect([...new Set(orgIds)].sort()).toEqual(['org-a', 'org-c'])
  })

  it('refuses a PIN someone else in the pool holds, with one generic line', async () => {
    pinHoldersInOrgs.mockResolvedValue([{ id: 'colleague', full_name: 'C', pin_hash: await hashPin('1234') }])
    const res = await POST(req('1234'))
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.success).toBe(false)
    expect(json.error).toBe('That PIN cannot be used. Please pick another.')
    expect(json.error).not.toMatch(/in use|another staff|taken|already/i)
    expect(updates).toEqual([])
  })

  it('writes a refused PIN to the audit log, without the PIN', async () => {
    pinHoldersInOrgs.mockResolvedValue([{ id: 'colleague', full_name: 'C', pin_hash: await hashPin('1234') }])
    await POST(req('1234'))
    expect(logAuditEvent).toHaveBeenCalledTimes(1)
    const [event] = logAuditEvent.mock.calls[0]
    expect(event).toMatchObject({ category: 'auth', action: 'auth.pin_set_refused', actor: { id: 'me' } })
    const { request: _request, ...written } = event
    expect(JSON.stringify(written)).not.toContain('1234')
    expect(JSON.stringify(written)).not.toContain('colleague')
  })

  it('writes nothing to the audit log when the PIN is saved', async () => {
    const res = await POST(req('1234'))
    expect(res.status).toBe(200)
    expect(logAuditEvent).not.toHaveBeenCalled()
  })

  it("does not count the caller's own current PIN as a clash", async () => {
    pinHoldersInOrgs.mockResolvedValue([{ id: 'me', full_name: 'Me', pin_hash: await hashPin('1234') }])
    const res = await POST(req('1234'))
    expect(res.status).toBe(200)
    expect(updates[0].pin_hash).toMatch(/^scrypt\$/)
  })
})
