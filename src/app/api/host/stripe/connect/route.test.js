// HOSTSETUP.1 — POST /api/host/stripe/connect: a signed-in host starts their
// own Stripe setup. One account however often it is pressed, only their own
// row, nothing under view-as, nothing for a Revolut host.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../tests/helpers/fake-db.js'

let session
let db
let limit
vi.mock('@/lib/host-auth', () => ({ getCurrentHost: vi.fn(async () => session) }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/rate-limit', async (orig) => ({ ...(await orig()), checkRateLimit: vi.fn(async () => limit) }))
vi.mock('@/lib/payments/stripe-connect', () => ({ createConnectedAccount: vi.fn(), createOnboardingLink: vi.fn(), retrieveAccountStatus: vi.fn() }))
vi.mock('@/lib/payments/apple-pay-domains', () => ({ registerCheckoutDomainsForAccount: vi.fn() }))

const { checkRateLimit } = await import('@/lib/rate-limit')
const { logError } = await import('@/lib/log')
const { createConnectedAccount, createOnboardingLink } = await import('@/lib/payments/stripe-connect')
const { POST } = await import('./route.js')

const ORG = '00000000-0000-4000-8000-00000000000a'
const HOST = '00000000-0000-4000-8000-0000000000c1'
const HOST2 = '00000000-0000-4000-8000-0000000000c2'
const row = (over = {}) => ({
  id: HOST, organization_id: ORG, name: 'A host', email: 'host@example.test',
  payment_provider: 'stripe_connect', stripe_connected_account_id: null, charges_enabled: false, ...over,
})
const stored = (id = HOST) => db.tables.event_hosts.find((h) => h.id === id)
const hostSession = (over = {}) => ({ host: { id: HOST, name: 'A host', payment_provider: 'stripe_connect', stripe_connected_account_id: null }, authUserId: '00000000-0000-4000-8000-0000000000f9', email: 'host@example.test', ...over })
const post = (origin = 'https://portal.example.test') => POST(new Request(`${origin}/api/host/stripe/connect`, { method: 'POST' }), {})

// One key, one account: how Stripe answers a repeated idempotency key.
function stripeWithIdempotency() {
  const made = new Map()
  let n = 0
  createConnectedAccount.mockImplementation(async ({ idempotencyKey }) => {
    if (made.has(idempotencyKey)) return made.get(idempotencyKey)
    n += 1
    made.set(idempotencyKey, `acct_${n}`)
    return `acct_${n}`
  })
  return { count: () => n }
}

beforeEach(() => {
  vi.clearAllMocks()
  session = hostSession()
  limit = { allowed: true }
  db = createFakeDb({ tables: { event_hosts: [row(), row({ id: HOST2, name: 'Another host', email: 'other@example.test' })] } })
  createConnectedAccount.mockResolvedValue('acct_1')
  createOnboardingLink.mockResolvedValue('https://connect.stripe.example/link')
})

describe('POST /api/host/stripe/connect', () => {
  it('401 without a host session, nothing created', async () => {
    session = null
    expect((await post()).status).toBe(401)
    expect(createConnectedAccount).not.toHaveBeenCalled()
  })

  it('403 view_only under view-as: no account, no link, no budget spent', async () => {
    session = hostSession({ impersonatedBy: { id: '00000000-0000-4000-8000-0000000000aa' } })
    const res = await post()
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ success: false, error: 'view_only' })
    expect(checkRateLimit).not.toHaveBeenCalled()
    expect(createConnectedAccount).not.toHaveBeenCalled()
    expect(createOnboardingLink).not.toHaveBeenCalled()
    expect(stored().stripe_connected_account_id).toBeNull()
  })

  it('404 for a host on the Revolut rail, and Stripe is never asked', async () => {
    stored().payment_provider = 'revolut'
    const res = await post()
    expect(res.status).toBe(404)
    expect(createConnectedAccount).not.toHaveBeenCalled()
    expect(createOnboardingLink).not.toHaveBeenCalled()
  })

  it('judges the rail from the stored row, not the session’s copy', async () => {
    session = hostSession({ host: { id: HOST, payment_provider: 'revolut' } })
    expect((await post()).status).toBe(200)
  })

  it('creates the account once, saves it on the host’s own row and answers the link', async () => {
    const res = await post()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { url: 'https://connect.stripe.example/link' } })
    expect(createConnectedAccount).toHaveBeenCalledWith({ name: 'A host', email: 'host@example.test', hostId: HOST, idempotencyKey: expect.stringMatching(new RegExp(`^host-connect-account:${HOST}:[0-9a-f]{16}$`)) })
    expect(stored().stripe_connected_account_id).toBe('acct_1')
    expect(stored(HOST2).stripe_connected_account_id).toBeNull()
  })

  it('Stripe returns to the origin the host is signed in on, with no claim in the address', async () => {
    await post('https://tenant.example.test')
    expect(createOnboardingLink).toHaveBeenCalledWith({
      accountId: 'acct_1',
      refreshUrl: 'https://tenant.example.test/api/host/stripe/refresh',
      returnUrl: 'https://tenant.example.test/host',
    })
  })

  it('an account that exists is carried on with, not made again', async () => {
    stored().stripe_connected_account_id = 'acct_have'
    expect((await post()).status).toBe(200)
    expect(createConnectedAccount).not.toHaveBeenCalled()
    expect(createOnboardingLink).toHaveBeenCalledWith(expect.objectContaining({ accountId: 'acct_have' }))
  })

  it('two presses at once end with one account', async () => {
    const stripe = stripeWithIdempotency()
    const [a, b] = await Promise.all([post(), post()])
    expect([a.status, b.status]).toEqual([200, 200])
    expect(stripe.count()).toBe(1)
    expect(stored().stripe_connected_account_id).toBe('acct_1')
    expect(createOnboardingLink.mock.calls.map((c) => c[0].accountId)).toEqual(['acct_1', 'acct_1'])
  })

  it('Stripe made the account but the save failed: 502, and the next press reuses that account', async () => {
    const stripe = stripeWithIdempotency()
    db.errors.event_hosts = { update: { message: 'connection reset: secret detail' } }
    const first = await post()
    expect(first.status).toBe(502)
    expect(JSON.stringify(await first.json())).not.toContain('secret detail')
    expect(createOnboardingLink).not.toHaveBeenCalled()

    delete db.errors.event_hosts
    expect((await post()).status).toBe(200)
    expect(stripe.count()).toBe(1)
    expect(stored().stripe_connected_account_id).toBe('acct_1')
  })

  it('a Stripe failure is a 502 without Stripe’s text or the account id in the log', async () => {
    stored().stripe_connected_account_id = 'acct_have'
    createOnboardingLink.mockRejectedValue(new Error('stripe says no'))
    const res = await post()
    expect(res.status).toBe(502)
    expect(JSON.stringify(await res.json())).not.toContain('stripe says no')
    expect(JSON.stringify(logError.mock.calls)).not.toContain('acct_have')
  })

  it('429 over the per-host budget, keyed on the host', async () => {
    limit = { allowed: false, remaining: 0, resetAt: new Date(Date.now() + 60_000), retryAfterSec: 60 }
    const res = await post()
    expect(res.status).toBe(429)
    expect(checkRateLimit).toHaveBeenCalledWith(db, `host-stripe-start:${HOST}`, { max: 10, windowMs: 15 * 60_000 })
    expect(createConnectedAccount).not.toHaveBeenCalled()
  })
})
