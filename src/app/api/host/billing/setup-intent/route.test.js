// HIREFEE.1 — POST /api/host/billing/setup-intent: a SetupIntent for the
// signed-in host's own Stripe customer; refused under view-as.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeBillingDb, hostSession, viewAsSession, jsonPost, HOST } from '@/lib/host-billing.test-helpers'

let session
let db
vi.mock('@/lib/host-auth', () => ({ getCurrentHost: vi.fn(async () => session) }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/host-hire-stripe', () => ({ ensureHostCustomer: vi.fn(), createCardSetupIntent: vi.fn() }))

const { ensureHostCustomer, createCardSetupIntent } = await import('@/lib/host-hire-stripe')
const { POST } = await import('./route.js')
const post = () => POST(jsonPost('/api/host/billing/setup-intent'), {})

beforeEach(() => {
  vi.clearAllMocks()
  session = hostSession()
  db = makeBillingDb()
  ensureHostCustomer.mockResolvedValue('cus_1')
  createCardSetupIntent.mockResolvedValue({ clientSecret: 'seti_1_secret_x' })
})

describe('POST /api/host/billing/setup-intent', () => {
  it('401 without a host session', async () => {
    session = null
    expect((await post()).status).toBe(401)
    expect(ensureHostCustomer).not.toHaveBeenCalled()
  })

  it('403 view_only under view-as, and nothing is created at Stripe', async () => {
    session = viewAsSession()
    const res = await post()
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ success: false, error: 'view_only' })
    expect(ensureHostCustomer).not.toHaveBeenCalled()
    expect(createCardSetupIntent).not.toHaveBeenCalled()
  })

  it("creates the SetupIntent on the host's own customer and returns its client secret", async () => {
    const res = await post()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { clientSecret: 'seti_1_secret_x' } })
    expect(ensureHostCustomer).toHaveBeenCalledWith(db, expect.objectContaining({ id: HOST, stripe_customer_id: 'cus_1' }))
    expect(createCardSetupIntent).toHaveBeenCalledWith('cus_1')
  })
})
