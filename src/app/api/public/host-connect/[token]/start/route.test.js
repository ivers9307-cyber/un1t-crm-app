// EVENTS-HOST.5 / HOSTSETUP.1 — POST /api/public/host-connect/[token]/start:
// the token page's "Connect Stripe". One account through the shared rule, and
// a failure answers fixed text, never Stripe's or the database's own.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../../tests/helpers/fake-db.js'

let db
let limit
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/host-onboarding-tokens', () => ({ verifyHostOnboardingToken: vi.fn() }))
vi.mock('@/lib/tenant-host', () => ({ resolveCustomerBaseUrl: vi.fn(async () => 'https://tenant.example.test') }))
vi.mock('@/lib/rate-limit', async (orig) => ({ ...(await orig()), checkRateLimit: vi.fn(async () => limit), getClientIp: () => '203.0.113.7' }))
vi.mock('@/lib/payments/stripe-connect', () => ({ createConnectedAccount: vi.fn(), createOnboardingLink: vi.fn(), retrieveAccountStatus: vi.fn() }))
vi.mock('@/lib/payments/apple-pay-domains', () => ({ registerCheckoutDomainsForAccount: vi.fn() }))

const { logError } = await import('@/lib/log')
const { verifyHostOnboardingToken } = await import('@/lib/host-onboarding-tokens')
const { createConnectedAccount, createOnboardingLink } = await import('@/lib/payments/stripe-connect')
const { POST } = await import('./route.js')

const HOST = '00000000-0000-4000-8000-0000000000c1'
const TOKEN = 'signed-token-value'
const post = () => POST(new Request(`https://tenant.example.test/api/public/host-connect/${TOKEN}/start`, { method: 'POST' }), { params: Promise.resolve({ token: TOKEN }) })
const stored = () => db.tables.event_hosts[0]

beforeEach(() => {
  vi.clearAllMocks()
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
  limit = { allowed: true }
  verifyHostOnboardingToken.mockReturnValue({ hostId: HOST })
  db = createFakeDb({ tables: { event_hosts: [{ id: HOST, name: 'A host', email: 'host@example.test', payment_provider: 'stripe_connect', stripe_connected_account_id: null, anchor_location_id: null }] } })
  createConnectedAccount.mockResolvedValue('acct_1')
  createOnboardingLink.mockResolvedValue('https://connect.stripe.example/link')
})

describe('POST /api/public/host-connect/[token]/start', () => {
  it('400 for a link that does not verify, nothing created', async () => {
    verifyHostOnboardingToken.mockReturnValue(null)
    expect((await post()).status).toBe(400)
    expect(createConnectedAccount).not.toHaveBeenCalled()
  })

  it('404 for a host on the Revolut rail', async () => {
    stored().payment_provider = 'revolut'
    expect((await post()).status).toBe(404)
    expect(createConnectedAccount).not.toHaveBeenCalled()
  })

  it('creates the account once, stores it and answers the link back to the token page', async () => {
    const res = await post()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { url: 'https://connect.stripe.example/link' } })
    expect(stored().stripe_connected_account_id).toBe('acct_1')
    expect(createConnectedAccount).toHaveBeenCalledWith(expect.objectContaining({ hostId: HOST, idempotencyKey: expect.stringContaining(`host-connect-account:${HOST}:`) }))
    expect(createOnboardingLink).toHaveBeenCalledWith({
      accountId: 'acct_1',
      refreshUrl: `https://tenant.example.test/api/public/host-connect/${TOKEN}/refresh`,
      returnUrl: `https://tenant.example.test/host-connect/${TOKEN}?done=1`,
    })
  })

  it('a Stripe failure is a 502 with fixed text; the log has the reason but not the token', async () => {
    createOnboardingLink.mockRejectedValue(new Error('No such account: stripe internal detail'))
    const res = await post()
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ success: false, error: 'Stripe onboarding failed. Try again.' })
    expect(logError).toHaveBeenCalledWith('host-connect-start', 'Stripe onboarding failed', { hostId: HOST, err: 'No such account: stripe internal detail' })
    expect(JSON.stringify(logError.mock.calls)).not.toContain(TOKEN)
  })

  it('a failed save answers the same fixed text, never the database’s', async () => {
    db.errors.event_hosts = { update: { message: 'relation secret_detail violates something' } }
    const res = await post()
    expect(res.status).toBe(502)
    expect(JSON.stringify(await res.json())).not.toContain('secret_detail')
    expect(createOnboardingLink).not.toHaveBeenCalled()
  })
})
