// HOSTSETUP.1 — GET /api/host/stripe/refresh: Stripe's "this link expired"
// address. A fresh link for the session's own host, or back to the portal.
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

const { createConnectedAccount, createOnboardingLink } = await import('@/lib/payments/stripe-connect')
const { GET } = await import('./route.js')

const HOST = '00000000-0000-4000-8000-0000000000c1'
const HOME = 'https://portal.example.test/host'
const hostSession = ({ host = {}, ...over } = {}) => ({ host: { id: HOST, payment_provider: 'stripe_connect', stripe_connected_account_id: 'acct_have', ...host }, authUserId: 'u1', ...over })
const get = () => GET(new Request('https://portal.example.test/api/host/stripe/refresh'), {})

beforeEach(() => {
  vi.clearAllMocks()
  session = hostSession()
  limit = { allowed: true }
  db = createFakeDb({ tables: { event_hosts: [{ id: HOST, name: 'A host', email: 'host@example.test', payment_provider: 'stripe_connect', stripe_connected_account_id: 'acct_have' }] } })
  createOnboardingLink.mockResolvedValue('https://connect.stripe.example/fresh')
})

describe('GET /api/host/stripe/refresh', () => {
  it('sends the browser on to a fresh link for the host’s own account', async () => {
    const res = await get()
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe('https://connect.stripe.example/fresh')
    expect(createOnboardingLink).toHaveBeenCalledWith({ accountId: 'acct_have', refreshUrl: 'https://portal.example.test/api/host/stripe/refresh', returnUrl: HOME })
    expect(createConnectedAccount).not.toHaveBeenCalled()
  })

  it.each([
    ['signed out', () => { session = null }],
    ['view-as', () => { session = hostSession({ impersonatedBy: { id: 'admin' } }) }],
    ['a host with no account yet (a visit never creates one)', () => { session = hostSession({ host: { stripe_connected_account_id: null } }) }],
    ['over the budget', () => { limit = { allowed: false, remaining: 0, resetAt: new Date(), retryAfterSec: 60 } }],
    ['a Revolut host', () => { db.tables.event_hosts[0].payment_provider = 'revolut' }],
    ['Stripe down', () => { createOnboardingLink.mockRejectedValue(new Error('down')) }],
  ])('%s goes back to the portal home', async (_name, arrange) => {
    arrange()
    const res = await get()
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe(HOME)
    expect(createConnectedAccount).not.toHaveBeenCalled()
  })
})
