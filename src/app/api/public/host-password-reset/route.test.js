// HOSTSETUP.1 — POST /api/public/host-password-reset: one answer whoever
// asks, and two budgets.
import { describe, it, expect, vi, beforeEach } from 'vitest'

let pending
const db = { marker: 'db' }
const limits = { ip: { allowed: true }, email: { allowed: true } }
vi.mock('next/server', async (orig) => ({ ...(await orig()), after: vi.fn((fn) => { pending = fn() }) }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/rate-limit', async (orig) => ({
  ...(await orig()),
  checkRateLimit: vi.fn(async (_db, key) => (key.includes(':ip:') ? limits.ip : limits.email)),
}))
vi.mock('@/lib/tenant-domains-edge', () => ({ resolveTenantOrgId: vi.fn(async () => 'org-1') }))
vi.mock('@/lib/host-password-reset', async (orig) => ({ ...(await orig()), sendHostPasswordReset: vi.fn() }))

const { after } = await import('next/server')
const { checkRateLimit } = await import('@/lib/rate-limit')
const { resolveTenantOrgId } = await import('@/lib/tenant-domains-edge')
const { sendHostPasswordReset, resetEmailFingerprint, HOST_RESET_GENERIC_MESSAGE } = await import('@/lib/host-password-reset')
const { POST } = await import('./route.js')

const post = (body, headers = {}) => POST(new Request('https://portal.example.test/api/public/host-password-reset', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', host: 'portal.example.test', 'x-vercel-forwarded-for': '203.0.113.7', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
}))
const answer = async (res) => ({ status: res.status, body: await res.json() })
const GENERIC = { status: 200, body: { success: true, data: { message: HOST_RESET_GENERIC_MESSAGE } } }

beforeEach(() => {
  vi.clearAllMocks()
  pending = undefined
  limits.ip = { allowed: true }
  limits.email = { allowed: true }
  resolveTenantOrgId.mockResolvedValue('org-1')
  sendHostPasswordReset.mockResolvedValue('sent')
})

describe('POST /api/public/host-password-reset', () => {
  it('the answer is identical for a host login, an unknown address, a staff login and a failed send', async () => {
    const seen = []
    for (const outcome of ['sent', 'unknown', 'staff', 'failed']) {
      sendHostPasswordReset.mockResolvedValueOnce(outcome)
      seen.push(await answer(await post({ email: `${outcome}@example.test` })))
      await pending
    }
    for (const a of seen) expect(a).toEqual(GENERIC)
    expect(sendHostPasswordReset).toHaveBeenCalledTimes(4)
  })

  it('answers before the lookup runs: the work is handed to after()', async () => {
    let release
    sendHostPasswordReset.mockReturnValueOnce(new Promise((r) => { release = r }))
    const res = await post({ email: 'Host@Example.test' }) // resolves while the send is still pending
    expect(await answer(res)).toEqual(GENERIC)
    expect(after).toHaveBeenCalledTimes(1)
    expect(sendHostPasswordReset).toHaveBeenCalledWith(db, 'host@example.test')
    release('sent')
  })

  it('never returns a token, a link or the address', async () => {
    const res = await post({ email: 'host@example.test' })
    const raw = JSON.stringify(await res.json())
    expect(raw).not.toContain('host@example.test')
    expect(raw).not.toMatch(/token|https?:/i)
  })

  it('a malformed address is a 400 and nothing is looked up', async () => {
    expect((await post({ email: 'not-an-email' })).status).toBe(400)
    expect((await post('{')).status).toBe(400)
    expect((await post({})).status).toBe(400)
    expect(sendHostPasswordReset).not.toHaveBeenCalled()
  })

  it('the address budget: 5 in 15 minutes per client address, keyed on the resolved tenant, then 429', async () => {
    await post({ email: 'host@example.test' })
    expect(checkRateLimit).toHaveBeenCalledWith(db, 'host-pw-reset:org-1:ip:203.0.113.7', { max: 5, windowMs: 15 * 60_000 })
    expect(resolveTenantOrgId).toHaveBeenCalledWith('portal.example.test', { db })

    limits.ip = { allowed: false, remaining: 0, resetAt: new Date(Date.now() + 60_000), retryAfterSec: 60 }
    sendHostPasswordReset.mockClear()
    const res = await post({ email: 'host@example.test' })
    expect(res.status).toBe(429)
    expect(sendHostPasswordReset).not.toHaveBeenCalled()
  })

  it('a host with no tenant (the CRM host, or a resolver that fails) is keyed as the platform', async () => {
    resolveTenantOrgId.mockResolvedValueOnce(null)
    await post({ email: 'host@example.test' })
    resolveTenantOrgId.mockRejectedValueOnce(new Error('down'))
    await post({ email: 'host@example.test' })
    const ipKeys = checkRateLimit.mock.calls.map((c) => c[1]).filter((k) => k.includes(':ip:'))
    expect(ipKeys).toEqual(['host-pw-reset:platform:ip:203.0.113.7', 'host-pw-reset:platform:ip:203.0.113.7'])
  })

  it('the email budget: 3 an hour by fingerprint; over it the answer is the same and nothing is sent', async () => {
    await post({ email: 'Host@Example.test' })
    const emailCall = checkRateLimit.mock.calls.find((c) => c[1].includes(':email:'))
    expect(emailCall[1]).toBe(`host-pw-reset:email:${resetEmailFingerprint('host@example.test')}`)
    expect(emailCall[1]).not.toContain('host@')
    expect(emailCall[2]).toEqual({ max: 3, windowMs: 60 * 60_000 })

    limits.email = { allowed: false, remaining: 0, resetAt: new Date(), retryAfterSec: 60 }
    sendHostPasswordReset.mockClear()
    expect(await answer(await post({ email: 'host@example.test' }))).toEqual(GENERIC)
    expect(sendHostPasswordReset).not.toHaveBeenCalled()
  })
})
