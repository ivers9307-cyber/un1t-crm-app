// POST /api/webhooks/stripe — the class booking row itself, on a fake database
// with the real payment state machine: a session Stripe completed but has not
// been paid for must leave the booking held, and the later async event decides.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../tests/helpers/fake-db.js'

vi.mock('@/lib/stripe', () => ({ verifyStripeWebhook: vi.fn(), getStripe: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/race-payments', () => ({ resolveRacePaymentByProviderRef: vi.fn(), markRacePaymentStatus: vi.fn() }))
vi.mock('@/lib/race-confirmations', () => ({ sendRaceConfirmations: vi.fn(), sendGapPaidEmail: vi.fn() }))
vi.mock('@/lib/orders', () => ({ syncOrderFromRacePayment: vi.fn() }))
vi.mock('@/lib/stripe-held-refund', () => ({ finishHeldStripeRefund: vi.fn() }))
vi.mock('@/lib/donation-payments', () => ({
  DONATION_COLS: 'id, status',
  DONATION_EVENT_COLS: 'id, charity',
  resolveDonationByRef: vi.fn(),
  markDonationPaymentStatus: vi.fn(),
  markDonationRefunded: vi.fn(),
  runPaidDonationSideEffects: vi.fn(),
}))
vi.mock('@/lib/qstash', () => ({ publishClassBookingJob: vi.fn(async () => {}) }))
vi.mock('@/lib/sale-alert-sources', () => ({ alertClassBookingSale: vi.fn(async () => ({ sent: true })) }))
vi.mock('@/lib/sale-alert', () => ({ ringSaleAfterResponse: vi.fn() }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/stripe-disputes', () => ({ STRIPE_DISPUTE_EVENTS: [], recordStripeDispute: vi.fn() }))
vi.mock('@/lib/payments/apple-pay-domains', () => ({ registerCheckoutDomainsForAccount: vi.fn() }))

const { POST } = await import('./route.js')
const { verifyStripeWebhook } = await import('@/lib/stripe')
const { createServerClient } = await import('@/lib/supabase')
const { publishClassBookingJob } = await import('@/lib/qstash')
const { ringSaleAfterResponse } = await import('@/lib/sale-alert')

const req = () => new Request('http://localhost/api/webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': 's' }, body: '{}' })
const event = (type, payment_status) => ({
  type, account: 'acct_test',
  data: { object: { id: 'cs_test_1', payment_status, amount_total: 1500, metadata: { domain: 'un1t_class_booking' } } },
})

let db
const row = () => db.tables.class_booking_requests[0]
beforeEach(() => {
  vi.clearAllMocks()
  db = createFakeDb({
    tables: {
      class_booking_requests: [{ id: 'cb1', payment_provider_ref: 'cs_test_1', payment_status: 'pending', status: 'awaiting_payment', amount_cents: 1500 }],
    },
  })
  createServerClient.mockReturnValue(db)
})

describe('POST /api/webhooks/stripe — class booking held until Stripe says paid', () => {
  it('a completed session that is still unpaid leaves the booking awaiting payment and queues nothing', async () => {
    verifyStripeWebhook.mockReturnValue(event('checkout.session.completed', 'unpaid'))
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(row()).toMatchObject({ payment_status: 'pending', status: 'awaiting_payment' })
    expect(publishClassBookingJob).not.toHaveBeenCalled()
    expect(ringSaleAfterResponse).not.toHaveBeenCalled()
  })

  it('the later async_payment_succeeded releases it once, and a replay releases nothing more', async () => {
    verifyStripeWebhook.mockReturnValue(event('checkout.session.completed', 'unpaid'))
    await POST(req())
    verifyStripeWebhook.mockReturnValue(event('checkout.session.async_payment_succeeded', 'paid'))
    await POST(req())
    expect(row()).toMatchObject({ payment_status: 'paid', status: 'queued' })
    expect(publishClassBookingJob).toHaveBeenCalledTimes(1)
    await POST(req())
    expect(publishClassBookingJob).toHaveBeenCalledTimes(1)
  })

  it('the later async_payment_failed ends the booking unpaid, and a late completion cannot revive it', async () => {
    verifyStripeWebhook.mockReturnValue(event('checkout.session.completed', 'unpaid'))
    await POST(req())
    verifyStripeWebhook.mockReturnValue(event('checkout.session.async_payment_failed', 'unpaid'))
    expect((await POST(req())).status).toBe(200)
    expect(row()).toMatchObject({ payment_status: 'failed', status: 'payment_failed' })
    expect(publishClassBookingJob).not.toHaveBeenCalled()
  })

  it('a paid completion still releases the booking at once', async () => {
    verifyStripeWebhook.mockReturnValue(event('checkout.session.completed', 'paid'))
    await POST(req())
    expect(row()).toMatchObject({ payment_status: 'paid', status: 'queued' })
    expect(publishClassBookingJob).toHaveBeenCalledWith('cb1')
  })
})
