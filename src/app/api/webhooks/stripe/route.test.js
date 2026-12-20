// POST /api/webhooks/stripe — the EVENT-MOVE.5 move_gap path only: a paid
// price difference gets the gap receipt (the move is settled inside
// markRacePaymentStatus), never the entry confirmation; a refunded one is
// logged and leaves the move settled.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/stripe', () => ({ verifyStripeWebhook: vi.fn(), getStripe: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/race-payments', () => ({ resolveRacePaymentByProviderRef: vi.fn(), markRacePaymentStatus: vi.fn() }))
vi.mock('@/lib/race-confirmations', () => ({
  sendRaceConfirmations: vi.fn(async () => ({ sent: ['email'] })),
  sendGapPaidEmail: vi.fn(async () => ({ sent: ['email'], skipped: [], failed: [] })),
}))
vi.mock('@/lib/orders', () => ({ syncOrderFromRacePayment: vi.fn(async () => {}) }))
vi.mock('@/lib/stripe-refund-sync', () => ({ refundPatchFromCharge: vi.fn(() => null) }))
vi.mock('@/lib/stripe-held-refund', () => ({ finishHeldStripeRefund: vi.fn(async () => ({ finished: false })) }))
vi.mock('@/lib/class-booking-payments', () => ({ resolveClassBookingPaymentByRef: vi.fn(), markClassBookingPaymentStatus: vi.fn() }))
vi.mock('@/lib/donation-payments', () => ({
  DONATION_COLS: 'id, status',
  DONATION_EVENT_COLS: 'id, charity',
  resolveDonationByRef: vi.fn(),
  markDonationPaymentStatus: vi.fn(),
  markDonationRefunded: vi.fn(),
  runPaidDonationSideEffects: vi.fn(),
}))
vi.mock('@/lib/charity-donations', () => ({ resolveCharitySettings: vi.fn(() => ({ match_multiplier: 2 })) }))
vi.mock('@/lib/qstash', () => ({ publishQueuePush: vi.fn(), publishClassBookingJob: vi.fn(async () => {}), CLASS_BOOKINGS_WORKER_PATH: '/x' }))
vi.mock('@/lib/sale-alert-sources', () => ({ alertClassBookingSale: vi.fn(async () => ({ sent: true })) }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/stripe-disputes', () => ({
  STRIPE_DISPUTE_EVENTS: ['charge.dispute.created', 'charge.dispute.updated', 'charge.dispute.closed', 'charge.dispute.funds_withdrawn', 'charge.dispute.funds_reinstated'],
  recordStripeDispute: vi.fn(async () => ({ recorded: true, status: 'needs_response', alerted: 'opened' })),
}))
vi.mock('@/lib/payments/apple-pay-domains', () => ({
  registerCheckoutDomainsForAccount: vi.fn(async () => ({ ok: true, results: [] })),
}))

const { POST } = await import('./route.js')
const { verifyStripeWebhook, getStripe } = await import('@/lib/stripe')
const { createServerClient } = await import('@/lib/supabase')
const { resolveRacePaymentByProviderRef, markRacePaymentStatus } = await import('@/lib/race-payments')
const { sendRaceConfirmations, sendGapPaidEmail } = await import('@/lib/race-confirmations')
const { logWarn, logError } = await import('@/lib/log')
const { recordStripeDispute } = await import('@/lib/stripe-disputes')
const { finishHeldStripeRefund } = await import('@/lib/stripe-held-refund')
const { refundPatchFromCharge } = await import('@/lib/stripe-refund-sync')
const { resolveClassBookingPaymentByRef, markClassBookingPaymentStatus } = await import('@/lib/class-booking-payments')
const { alertClassBookingSale } = await import('@/lib/sale-alert-sources')
const { registerCheckoutDomainsForAccount } = await import('@/lib/payments/apple-pay-domains')
const { resolveDonationByRef, markDonationPaymentStatus, markDonationRefunded, runPaidDonationSideEffects } = await import('@/lib/donation-payments')
const { publishClassBookingJob } = await import('@/lib/qstash')

const GAP = { id: 'gp1', kind: 'move_gap', registration_move_id: 'mv1', status: 'pending' }
const completedEvent = { type: 'checkout.session.completed', data: { object: { id: 'cs_1', amount_total: 1000, payment_status: 'paid', metadata: { domain: 'un1t_race_gap' } } } }
const req = () => new Request('http://localhost/api/webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': 's' }, body: '{}' })

beforeEach(() => {
  vi.clearAllMocks()
  createServerClient.mockReturnValue({})
  verifyStripeWebhook.mockReturnValue(completedEvent)
  resolveRacePaymentByProviderRef.mockResolvedValue(GAP)
  markRacePaymentStatus.mockResolvedValue({ applied: { status: 'completed', kind: 'move_gap' }, state_changed: true })
})

describe('POST /api/webhooks/stripe — move_gap (EVENT-MOVE.5)', () => {
  it('a fresh completion marks the payment and sends the gap receipt, never the entry confirmation', async () => {
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(markRacePaymentStatus).toHaveBeenCalledWith(expect.objectContaining({ payment: GAP, revolutState: 'completed', revolutAmount: 1000 }))
    expect(sendGapPaidEmail).toHaveBeenCalledTimes(1)
    expect(sendGapPaidEmail).toHaveBeenCalledWith(expect.objectContaining({ paymentId: 'gp1' }))
    expect(sendRaceConfirmations).not.toHaveBeenCalled()
  })
  it('a retry on an already-completed gap payment sends nothing', async () => {
    markRacePaymentStatus.mockResolvedValue({ applied: null, state_changed: false })
    await POST(req())
    expect(sendGapPaidEmail).not.toHaveBeenCalled()
    expect(sendRaceConfirmations).not.toHaveBeenCalled()
  })
  it('an entry payment still gets the entry confirmation, not the gap receipt', async () => {
    resolveRacePaymentByProviderRef.mockResolvedValue({ id: 'p1', kind: 'entry' })
    markRacePaymentStatus.mockResolvedValue({ applied: { status: 'completed' }, state_changed: true })
    await POST(req())
    expect(sendRaceConfirmations).toHaveBeenCalledWith(expect.objectContaining({ paymentId: 'p1' }))
    expect(sendGapPaidEmail).not.toHaveBeenCalled()
  })
  it('a thrown receipt is logged and still answers 200', async () => {
    sendGapPaidEmail.mockRejectedValueOnce(new Error('boom'))
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(logWarn).toHaveBeenCalledWith('stripe-webhook', 'gap receipt failed', expect.objectContaining({ paymentId: 'gp1' }))
  })
  it('charge.refunded on a gap payment logs that the move stays settled, and writes nothing to the move', async () => {
    verifyStripeWebhook.mockReturnValue({ type: 'charge.refunded', account: 'acct_1', data: { object: { id: 'ch_1', payment_intent: 'pi_1' } } })
    getStripe.mockReturnValue({ checkout: { sessions: { list: vi.fn(async () => ({ data: [{ id: 'cs_1' }] })) } } })
    const from = vi.fn()
    createServerClient.mockReturnValue({ from })
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(logWarn).toHaveBeenCalledWith('stripe-webhook', expect.stringContaining('the move stays settled'), { paymentId: 'gp1', moveId: 'mv1' })
    expect(from).not.toHaveBeenCalledWith('registration_moves')
  })
})

describe('POST /api/webhooks/stripe — un1t_donation (CHARITY.7)', () => {
  const DON = { id: 'd1', status: 'awaiting_payment', race_event_id: 'ev1', connected_account_id: 'acct_1' }
  const PAID = { ...DON, status: 'paid' }
  const RACE = { id: 'ev1', charity: { match_multiplier: 2 } }
  const donationEvent = (type) => ({ type, data: { object: { id: 'cs_9', amount_total: 2500, payment_status: type === 'checkout.session.expired' ? 'unpaid' : 'paid', metadata: { domain: 'un1t_donation' } } } })
  const refundEvent = { type: 'charge.refunded', account: 'acct_1', data: { object: { id: 'ch_1', payment_intent: 'pi_1' } } }
  const sessionsFor = (id) => ({ checkout: { sessions: { list: vi.fn(async () => ({ data: [{ id }] })) } } })
  let donationReads
  beforeEach(() => {
    donationReads = { data: PAID, error: null }
    const chain = (table) => {
      const c = { select: () => c, eq: () => c, maybeSingle: async () => (table === 'donations' ? donationReads : { data: RACE, error: null }) }
      return c
    }
    createServerClient.mockReturnValue({ from: vi.fn(chain) })
    resolveDonationByRef.mockResolvedValue(DON)
    markDonationPaymentStatus.mockResolvedValue({ status: 'paid', changed: true })
    markDonationRefunded.mockResolvedValue({ changed: true })
    runPaidDonationSideEffects.mockResolvedValue({})
  })

  it('checkout.session.completed marks the donation paid, re-reads, runs side effects, and never touches race_payments', async () => {
    verifyStripeWebhook.mockReturnValue(donationEvent('checkout.session.completed'))
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(resolveDonationByRef).toHaveBeenCalledWith(expect.anything(), 'cs_9')
    expect(markDonationPaymentStatus).toHaveBeenCalledWith(expect.objectContaining({ donation: DON, providerState: 'completed', providerAmount: 2500, multiplier: 2 }))
    expect(runPaidDonationSideEffects).toHaveBeenCalledWith(expect.objectContaining({ donation: PAID, race: RACE, observerWon: true }))
    expect(resolveRacePaymentByProviderRef).not.toHaveBeenCalled()
  })
  it('a replayed completion on an already-paid row still runs the (stamp-keyed) side effects', async () => {
    verifyStripeWebhook.mockReturnValue(donationEvent('checkout.session.completed'))
    resolveDonationByRef.mockResolvedValue(PAID)
    markDonationPaymentStatus.mockResolvedValue({ status: 'paid', changed: false })
    await POST(req())
    expect(runPaidDonationSideEffects).toHaveBeenCalledTimes(1)
    expect(runPaidDonationSideEffects).toHaveBeenCalledWith(expect.objectContaining({ observerWon: false }))
  })
  it('an unknown donation session answers 200 and does nothing', async () => {
    verifyStripeWebhook.mockReturnValue(donationEvent('checkout.session.completed'))
    resolveDonationByRef.mockResolvedValue(null)
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(markDonationPaymentStatus).not.toHaveBeenCalled()
    expect(runPaidDonationSideEffects).not.toHaveBeenCalled()
  })
  it('checkout.session.expired marks the donation expired', async () => {
    verifyStripeWebhook.mockReturnValue(donationEvent('checkout.session.expired'))
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(markDonationPaymentStatus).toHaveBeenCalledWith(expect.objectContaining({ donation: DON, providerState: 'expired' }))
    expect(runPaidDonationSideEffects).not.toHaveBeenCalled()
    expect(resolveRacePaymentByProviderRef).not.toHaveBeenCalled()
  })
  it('charge.refunded with no race_payments match but a donations match marks the donation refunded', async () => {
    verifyStripeWebhook.mockReturnValue(refundEvent)
    getStripe.mockReturnValue(sessionsFor('cs_9'))
    resolveRacePaymentByProviderRef.mockResolvedValue(null)
    resolveDonationByRef.mockResolvedValue(PAID)
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(resolveDonationByRef).toHaveBeenCalledWith(expect.anything(), 'cs_9')
    expect(markDonationRefunded).toHaveBeenCalledWith({ db: expect.anything(), donationId: 'd1', byProfileId: null })
  })
  it('charge.refunded with neither a race payment nor a donation does not refund anything', async () => {
    verifyStripeWebhook.mockReturnValue(refundEvent)
    getStripe.mockReturnValue(sessionsFor('cs_9'))
    resolveRacePaymentByProviderRef.mockResolvedValue(null)
    resolveDonationByRef.mockResolvedValue(null)
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(markDonationRefunded).not.toHaveBeenCalled()
  })
  it('charge.refunded on a race payment never looks at donations', async () => {
    verifyStripeWebhook.mockReturnValue(refundEvent)
    getStripe.mockReturnValue(sessionsFor('cs_1'))
    resolveRacePaymentByProviderRef.mockResolvedValue(GAP)
    await POST(req())
    expect(resolveDonationByRef).not.toHaveBeenCalled()
  })
})

// REFUNDCANCEL.1 — a refund started in the CRM whose answer was lost is
// finished here, from the order as it stood BEFORE this delivery's sync.
describe('POST /api/webhooks/stripe — charge.refunded finishes a held refund (REFUNDCANCEL.1)', () => {
  const ENTRY = { id: 'p1', kind: 'entry', status: 'completed' }
  const event = { type: 'charge.refunded', account: 'acct_1', data: { object: { id: 'ch_1', payment_intent: 'pi_1', amount_refunded: 1500 } } }
  beforeEach(() => {
    verifyStripeWebhook.mockReturnValue(event)
    getStripe.mockReturnValue({ checkout: { sessions: { list: vi.fn(async () => ({ data: [{ id: 'cs_1' }] })) } } })
    resolveRacePaymentByProviderRef.mockResolvedValue(ENTRY)
  })
  it("hands the resolved payment and a way to read the charge's refunds to the held-refund check, before the patch", async () => {
    const db = {}
    createServerClient.mockReturnValue(db)
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(finishHeldStripeRefund).toHaveBeenCalledWith(db, { paymentId: 'p1', listRefunds: expect.any(Function) })
    expect(finishHeldStripeRefund.mock.invocationCallOrder[0]).toBeLessThan(refundPatchFromCharge.mock.invocationCallOrder[0])
    // The list is this charge's refunds, read on the host's own account.
    const refundsList = vi.fn(async () => ({ data: [{ id: 're_1' }] }))
    getStripe.mockReturnValue({ refunds: { list: refundsList } })
    expect(await finishHeldStripeRefund.mock.calls[0][1].listRefunds()).toEqual([{ id: 're_1' }])
    expect(refundsList).toHaveBeenCalledWith({ payment_intent: 'pi_1', limit: 100 }, { stripeAccount: 'acct_1' })
  })
})

// HOSTAPPLEPAY.1 — the first account.updated with charges enabled registers
// our checkout domains on the host's account (Apple Pay on direct charges).
describe('POST /api/webhooks/stripe — account.updated (HOSTAPPLEPAY.1)', () => {
  function hostDb(host) {
    const updates = []
    const db = {
      updates,
      from: vi.fn(() => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: host, error: null }) }) }),
        update: (patch) => ({ eq: async () => { updates.push(patch); return { error: null } } }),
      })),
    }
    return db
  }
  const accountEvent = (charges) => ({
    type: 'account.updated',
    data: { object: { id: 'acct_h', charges_enabled: charges, payouts_enabled: charges, details_submitted: true, requirements: { currently_due: [] } } },
  })

  it('registers the domains when the host first becomes able to charge', async () => {
    const db = hostDb({ id: 'h1', onboarding_completed_at: null })
    createServerClient.mockReturnValue(db)
    verifyStripeWebhook.mockReturnValue(accountEvent(true))
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(db.updates[0]).toEqual(expect.objectContaining({ charges_enabled: true }))
    expect(registerCheckoutDomainsForAccount).toHaveBeenCalledWith(db, 'acct_h')
  })

  it('does not re-register on later updates of an onboarded host, or while charges are off', async () => {
    createServerClient.mockReturnValue(hostDb({ id: 'h1', onboarding_completed_at: '2026-01-01T00:00:00Z' }))
    verifyStripeWebhook.mockReturnValue(accountEvent(true))
    await POST(req())
    createServerClient.mockReturnValue(hostDb({ id: 'h1', onboarding_completed_at: null }))
    verifyStripeWebhook.mockReturnValue(accountEvent(false))
    await POST(req())
    expect(registerCheckoutDomainsForAccount).not.toHaveBeenCalled()
  })

  it('an account that is not a host registers nothing', async () => {
    createServerClient.mockReturnValue(hostDb(null))
    verifyStripeWebhook.mockReturnValue(accountEvent(true))
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(registerCheckoutDomainsForAccount).not.toHaveBeenCalled()
  })
})

// SALEALERT.1 — a paid class-funnel intro rings the sale push on its first release only.
describe('POST /api/webhooks/stripe — class booking sale push', () => {
  const ROW = { id: 'cb1', location_id: 'loc-1', status: 'awaiting_payment', payment_status: 'pending' }
  const bookingEvent = { type: 'checkout.session.completed', data: { object: { id: 'cs_cb', amount_total: 1500, payment_status: 'paid', metadata: { domain: 'un1t_class_booking' } } } }
  beforeEach(() => {
    verifyStripeWebhook.mockReturnValue(bookingEvent)
    resolveClassBookingPaymentByRef.mockResolvedValue(ROW)
  })

  it('a first release rings once with the amount Stripe took', async () => {
    markClassBookingPaymentStatus.mockResolvedValue({ released: true })
    expect((await POST(req())).status).toBe(200)
    expect(alertClassBookingSale).toHaveBeenCalledTimes(1)
    expect(alertClassBookingSale).toHaveBeenCalledWith(expect.anything(), ROW, { paidAmountCents: 1500 })
  })

  it('a replay that released nothing rings nothing', async () => {
    markClassBookingPaymentStatus.mockResolvedValue({ released: false })
    await POST(req())
    expect(alertClassBookingSale).not.toHaveBeenCalled()
  })
})

describe('POST /api/webhooks/stripe — disputes (STRIPEDISPUTE.1)', () => {
  const STRIPE = { disputes: {}, checkout: {} }
  const disputeEvent = (type) => ({ id: 'evt_1', type, account: 'acct_1', data: { object: { id: 'du_1', payment_intent: 'pi_1', status: 'needs_response' } } })
  beforeEach(() => { getStripe.mockReturnValue(STRIPE) })

  it.each(['charge.dispute.created', 'charge.dispute.updated', 'charge.dispute.closed', 'charge.dispute.funds_withdrawn', 'charge.dispute.funds_reinstated'])(
    '%s is handed to the dispute recorder and answers 200', async (type) => {
      const event = disputeEvent(type)
      verifyStripeWebhook.mockReturnValue(event)
      const res = await POST(req())
      expect(res.status).toBe(200)
      expect(recordStripeDispute).toHaveBeenCalledTimes(1)
      expect(recordStripeDispute).toHaveBeenCalledWith(expect.anything(), event, STRIPE)
      expect(resolveRacePaymentByProviderRef).not.toHaveBeenCalled()
    })

  it('a dispute on a charge the CRM never took answers 200 without an error log', async () => {
    verifyStripeWebhook.mockReturnValue(disputeEvent('charge.dispute.created'))
    recordStripeDispute.mockResolvedValueOnce({ recorded: false, reason: 'not_ours' })
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(logError).not.toHaveBeenCalled()
  })

  it('a dispute that could not be recorded is logged at error level and answers 500, so Stripe sends it again', async () => {
    verifyStripeWebhook.mockReturnValue(disputeEvent('charge.dispute.created'))
    recordStripeDispute.mockRejectedValueOnce(new Error('db down'))
    const res = await POST(req())
    expect(res.status).toBe(500)
    expect(logError).toHaveBeenCalledWith('stripe-webhook', 'dispute not recorded; asking Stripe to redeliver', expect.objectContaining({ disputeId: 'du_1', type: 'charge.dispute.created', account: 'acct_1' }))
  })

  it('other events never reach the dispute recorder', async () => {
    await POST(req())
    expect(recordStripeDispute).not.toHaveBeenCalled()
  })
})

// A bank debit completes the Checkout Session days before the money moves:
// Stripe says payment_status 'unpaid' and follows with async_payment_succeeded
// or async_payment_failed. Only a session Stripe calls paid settles a sale.
describe('POST /api/webhooks/stripe — a completed session settles only when Stripe says it is paid', () => {
  const ROW = { id: 'cb1', location_id: 'loc-1', status: 'awaiting_payment', payment_status: 'pending' }
  const DON = { id: 'd1', status: 'awaiting_payment', race_event_id: 'ev1', connected_account_id: 'acct_1' }
  const ENTRY = { id: 'p1', kind: 'entry', status: 'pending' }
  const sessionEvent = (type, payment_status, domain) => ({
    type, account: 'acct_1', data: { object: { id: 'cs_1', amount_total: 1500, payment_status, metadata: domain ? { domain } : {} } },
  })
  beforeEach(() => {
    const chain = (table) => {
      const c = { select: () => c, eq: () => c, maybeSingle: async () => ({ data: table === 'donations' ? { ...DON, status: 'paid' } : { id: 'ev1' }, error: null }) }
      return c
    }
    createServerClient.mockReturnValue({ from: vi.fn(chain) })
    resolveClassBookingPaymentByRef.mockResolvedValue(ROW)
    markClassBookingPaymentStatus.mockResolvedValue({ released: true })
    resolveDonationByRef.mockResolvedValue(DON)
    markDonationPaymentStatus.mockResolvedValue({ status: 'paid', changed: true })
    runPaidDonationSideEffects.mockResolvedValue({})
    resolveRacePaymentByProviderRef.mockResolvedValue(ENTRY)
    markRacePaymentStatus.mockResolvedValue({ applied: { status: 'completed' }, state_changed: true })
  })

  it.each(['unpaid', undefined, 'something_new'])('a completed class booking session with payment_status %s releases nothing', async (status) => {
    verifyStripeWebhook.mockReturnValue(sessionEvent('checkout.session.completed', status, 'un1t_class_booking'))
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(markClassBookingPaymentStatus).not.toHaveBeenCalled()
    expect(publishClassBookingJob).not.toHaveBeenCalled()
    expect(alertClassBookingSale).not.toHaveBeenCalled()
  })
  it('a completed but unpaid donation session marks nothing and runs no paid side effects', async () => {
    verifyStripeWebhook.mockReturnValue(sessionEvent('checkout.session.completed', 'unpaid', 'un1t_donation'))
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(markDonationPaymentStatus).not.toHaveBeenCalled()
    expect(runPaidDonationSideEffects).not.toHaveBeenCalled()
  })
  it('a completed but unpaid entry session completes no payment and sends no confirmation', async () => {
    verifyStripeWebhook.mockReturnValue(sessionEvent('checkout.session.completed', 'unpaid'))
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(markRacePaymentStatus).not.toHaveBeenCalled()
    expect(sendRaceConfirmations).not.toHaveBeenCalled()
    expect(sendGapPaidEmail).not.toHaveBeenCalled()
  })
  it('a session that needed no payment settles like a paid one', async () => {
    verifyStripeWebhook.mockReturnValue(sessionEvent('checkout.session.completed', 'no_payment_required'))
    await POST(req())
    expect(markRacePaymentStatus).toHaveBeenCalledWith(expect.objectContaining({ payment: ENTRY, revolutState: 'completed' }))
  })

  it('async_payment_succeeded settles a class booking exactly as a paid completion does', async () => {
    verifyStripeWebhook.mockReturnValue(sessionEvent('checkout.session.async_payment_succeeded', 'paid', 'un1t_class_booking'))
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(markClassBookingPaymentStatus).toHaveBeenCalledWith(expect.objectContaining({ request: ROW, providerState: 'completed', providerAmount: 1500 }))
    expect(publishClassBookingJob).toHaveBeenCalledWith('cb1')
    expect(alertClassBookingSale).toHaveBeenCalledTimes(1)
  })
  it('async_payment_succeeded settles a donation and an entry', async () => {
    verifyStripeWebhook.mockReturnValue(sessionEvent('checkout.session.async_payment_succeeded', 'paid', 'un1t_donation'))
    await POST(req())
    expect(markDonationPaymentStatus).toHaveBeenCalledWith(expect.objectContaining({ donation: DON, providerState: 'completed', providerAmount: 1500 }))
    expect(runPaidDonationSideEffects).toHaveBeenCalledTimes(1)
    verifyStripeWebhook.mockReturnValue(sessionEvent('checkout.session.async_payment_succeeded', 'paid'))
    await POST(req())
    expect(markRacePaymentStatus).toHaveBeenCalledWith(expect.objectContaining({ payment: ENTRY, revolutState: 'completed', revolutAmount: 1500 }))
    expect(sendRaceConfirmations).toHaveBeenCalledWith(expect.objectContaining({ paymentId: 'p1' }))
  })

  it('async_payment_failed releases the pending class booking, donation and entry as failed, and settles nothing', async () => {
    verifyStripeWebhook.mockReturnValue(sessionEvent('checkout.session.async_payment_failed', 'unpaid', 'un1t_class_booking'))
    expect((await POST(req())).status).toBe(200)
    expect(markClassBookingPaymentStatus).toHaveBeenCalledTimes(1)
    expect(markClassBookingPaymentStatus).toHaveBeenCalledWith(expect.objectContaining({ request: ROW, providerState: 'failed', providerAmount: null }))
    expect(publishClassBookingJob).not.toHaveBeenCalled()

    verifyStripeWebhook.mockReturnValue(sessionEvent('checkout.session.async_payment_failed', 'unpaid', 'un1t_donation'))
    expect((await POST(req())).status).toBe(200)
    expect(markDonationPaymentStatus).toHaveBeenCalledTimes(1)
    expect(markDonationPaymentStatus).toHaveBeenCalledWith(expect.objectContaining({ donation: DON, providerState: 'failed', providerAmount: null }))
    expect(runPaidDonationSideEffects).not.toHaveBeenCalled()

    verifyStripeWebhook.mockReturnValue(sessionEvent('checkout.session.async_payment_failed', 'unpaid'))
    expect((await POST(req())).status).toBe(200)
    expect(markRacePaymentStatus).toHaveBeenCalledTimes(1)
    expect(markRacePaymentStatus).toHaveBeenCalledWith(expect.objectContaining({ payment: ENTRY, revolutState: 'failed', revolutAmount: null }))
    expect(sendRaceConfirmations).not.toHaveBeenCalled()
  })
})

// STRIPERECON.1 — a paid session whose settle did not land because something
// FAILED answers non-2xx, so Stripe sends the event again. "Nothing to do"
// (an unknown session, a compare-and-set another observer won) and a failed
// email after the settle landed still answer 200.
describe('POST /api/webhooks/stripe — a settle that failed asks Stripe to redeliver (STRIPERECON.1)', () => {
  const DON = { id: 'd1', status: 'awaiting_payment', race_event_id: 'ev1', connected_account_id: 'acct_1' }
  const ENTRY = { id: 'p1', kind: 'entry', status: 'pending' }
  const paid = (domain, type = 'checkout.session.completed') => ({
    type, account: 'acct_1', data: { object: { id: 'cs_1', amount_total: 1500, payment_status: 'paid', metadata: domain ? { domain } : {} } },
  })
  let raceRead
  beforeEach(() => {
    raceRead = { data: { id: 'ev1' }, error: null }
    const chain = (table) => {
      const c = { select: () => c, eq: () => c, maybeSingle: async () => (table === 'donations' ? { data: { ...DON, status: 'paid' }, error: null } : raceRead) }
      return c
    }
    createServerClient.mockReturnValue({ from: vi.fn(chain) })
    resolveRacePaymentByProviderRef.mockResolvedValue(ENTRY)
    markRacePaymentStatus.mockResolvedValue({ applied: { status: 'completed' }, state_changed: true })
    resolveDonationByRef.mockResolvedValue(DON)
    markDonationPaymentStatus.mockResolvedValue({ status: 'paid', changed: true })
    runPaidDonationSideEffects.mockResolvedValue({})
  })

  it('reads the entry so that a failed read throws instead of reading as "no such payment"', async () => {
    verifyStripeWebhook.mockReturnValue(paid())
    await POST(req())
    expect(resolveRacePaymentByProviderRef).toHaveBeenCalledWith(expect.anything(), 'cs_1', { throwOnError: true })
  })
  it.each(['checkout.session.completed', 'checkout.session.async_payment_succeeded'])('%s: an entry lookup that failed answers 500 and marks nothing', async (type) => {
    verifyStripeWebhook.mockReturnValue(paid(null, type))
    resolveRacePaymentByProviderRef.mockRejectedValue(new Error('connection reset'))
    const res = await POST(req())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ success: false, error: 'Payment not settled' })
    expect(markRacePaymentStatus).not.toHaveBeenCalled()
    expect(logError).toHaveBeenCalledWith('stripe-webhook', expect.stringContaining('asking Stripe to redeliver'), expect.objectContaining({ sessionId: 'cs_1', type }))
  })
  it('an entry status write that failed answers 500 and sends no confirmation', async () => {
    verifyStripeWebhook.mockReturnValue(paid())
    markRacePaymentStatus.mockResolvedValue({ applied: null, state_changed: false, error: new Error('deadlock detected') })
    const res = await POST(req())
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('deadlock')
    expect(sendRaceConfirmations).not.toHaveBeenCalled()
  })
  it('a status write that throws answers 500', async () => {
    verifyStripeWebhook.mockReturnValue(paid())
    markRacePaymentStatus.mockRejectedValue(new Error('boom'))
    expect((await POST(req())).status).toBe(500)
  })
  it('a compare-and-set another observer won answers 200 and sends nothing', async () => {
    verifyStripeWebhook.mockReturnValue(paid())
    markRacePaymentStatus.mockResolvedValue({ applied: null, state_changed: false })
    expect((await POST(req())).status).toBe(200)
    expect(sendRaceConfirmations).not.toHaveBeenCalled()
  })
  it('a session with no row of ours answers 200', async () => {
    verifyStripeWebhook.mockReturnValue(paid())
    resolveRacePaymentByProviderRef.mockResolvedValue(null)
    expect((await POST(req())).status).toBe(200)
    expect(markRacePaymentStatus).not.toHaveBeenCalled()
  })
  it('a confirmation email that failed after the settle landed answers 200', async () => {
    verifyStripeWebhook.mockReturnValue(paid())
    sendRaceConfirmations.mockRejectedValueOnce(new Error('postmark down'))
    expect((await POST(req())).status).toBe(200)
    expect(logWarn).toHaveBeenCalledWith('stripe-webhook', 'race confirmations failed', expect.objectContaining({ paymentId: 'p1' }))
  })

  it('a donation lookup that failed answers 500', async () => {
    verifyStripeWebhook.mockReturnValue(paid('un1t_donation'))
    resolveDonationByRef.mockRejectedValue(new Error('connection reset'))
    expect((await POST(req())).status).toBe(500)
    expect(markDonationPaymentStatus).not.toHaveBeenCalled()
  })
  it('a donation whose event row could not be read answers 500 and marks nothing', async () => {
    verifyStripeWebhook.mockReturnValue(paid('un1t_donation'))
    raceRead = { data: null, error: new Error('timeout') }
    expect((await POST(req())).status).toBe(500)
    expect(markDonationPaymentStatus).not.toHaveBeenCalled()
  })
  it('a donation status write that failed answers 500 and runs no paid side effects', async () => {
    verifyStripeWebhook.mockReturnValue(paid('un1t_donation'))
    markDonationPaymentStatus.mockRejectedValue(new Error('deadlock detected'))
    expect((await POST(req())).status).toBe(500)
    expect(runPaidDonationSideEffects).not.toHaveBeenCalled()
  })
  it('a donation receipt that failed after the mark answers 200', async () => {
    verifyStripeWebhook.mockReturnValue(paid('un1t_donation'))
    runPaidDonationSideEffects.mockRejectedValue(new Error('postmark down'))
    expect((await POST(req())).status).toBe(200)
  })

  it('a class booking settle that throws keeps answering 200 (unchanged)', async () => {
    verifyStripeWebhook.mockReturnValue(paid('un1t_class_booking'))
    resolveClassBookingPaymentByRef.mockRejectedValue(new Error('boom'))
    expect((await POST(req())).status).toBe(200)
  })
  it('a release (expired checkout) that fails keeps answering 200 (unchanged)', async () => {
    verifyStripeWebhook.mockReturnValue({ type: 'checkout.session.expired', data: { object: { id: 'cs_1', payment_status: 'unpaid', metadata: {} } } })
    markRacePaymentStatus.mockResolvedValue({ applied: null, state_changed: false, error: new Error('deadlock detected') })
    expect((await POST(req())).status).toBe(200)
    resolveRacePaymentByProviderRef.mockRejectedValue(new Error('boom'))
    expect((await POST(req())).status).toBe(200)
  })
})
