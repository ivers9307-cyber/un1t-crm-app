// HIREFEE.1 — POST /api/host/billing/fees/[id]/pay: Pay now on an
// outstanding fee. Stripe is asked first (a succeeded payment settles the fee,
// one processing refuses), every open intent is cancelled before a new one is
// made, and a client secret is returned only for an intent recorded on a row
// that is still outstanding.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  makeBillingDb, hostSession, viewAsSession, jsonPost, params, feeOf, HOST, FEE, FEE2,
} from '@/lib/host-billing.test-helpers'

let session
let db
vi.mock('@/lib/host-auth', () => ({ getCurrentHost: vi.fn(async () => session) }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/host-hire-stripe', () => ({
  ensureHostCustomer: vi.fn(),
  findFeePaymentIntents: vi.fn(),
  cancelPaymentIntent: vi.fn(),
  createPayNowIntent: vi.fn(),
  chargeSavedCard: vi.fn(),
}))
vi.mock('@/lib/host-hire-fee-notify', () => ({ notifyHireFeeCharged: vi.fn(async () => ({ sent: true })), notifyHireFeeOutstanding: vi.fn() }))

const stripe = await import('@/lib/host-hire-stripe')
const { notifyHireFeeCharged } = await import('@/lib/host-hire-fee-notify')
const { logError } = await import('@/lib/log')
const { POST } = await import('./route.js')
const pay = (id = FEE, body) => POST(jsonPost(`/api/host/billing/fees/${id}/pay`, body), params(id))
const hostOf = () => db.tables.event_hosts.find((h) => h.id === HOST)

beforeEach(() => {
  vi.clearAllMocks()
  session = hostSession()
  db = makeBillingDb()
  stripe.ensureHostCustomer.mockResolvedValue('cus_1')
  stripe.findFeePaymentIntents.mockResolvedValue([])
  stripe.cancelPaymentIntent.mockResolvedValue(true)
  stripe.createPayNowIntent.mockResolvedValue({ clientSecret: 'pi_new_secret_x', paymentIntentId: 'pi_new' })
})

describe('POST /api/host/billing/fees/[id]/pay', () => {
  it('401 without a host session', async () => {
    session = null
    expect((await pay()).status).toBe(401)
  })

  it('403 view_only under view-as; nothing at Stripe', async () => {
    session = viewAsSession()
    const res = await pay()
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ success: false, error: 'view_only' })
    expect(stripe.findFeePaymentIntents).not.toHaveBeenCalled()
    expect(stripe.createPayNowIntent).not.toHaveBeenCalled()
  })

  it("404 for another host's fee, an unknown id or a malformed id; nothing at Stripe, nothing written", async () => {
    for (const id of [FEE2, '00000000-0000-4000-8000-0000000000ff', 'not-a-uuid']) {
      const res = await pay(id)
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ success: false, error: 'Not found' })
    }
    expect(stripe.findFeePaymentIntents).not.toHaveBeenCalled()
    expect(stripe.createPayNowIntent).not.toHaveBeenCalled()
    expect(feeOf(db, FEE2).stripe_payment_intent_id).toBe('pi_declined')
  })

  it.each(['charging', 'pending', 'retry_scheduled', 'charged', 'waived', 'refunded', 'skipped'])('409 for a %s fee; Stripe is not asked', async (status) => {
    feeOf(db).status = status
    const res = await pay()
    expect(res.status).toBe(409)
    expect(stripe.findFeePaymentIntents).not.toHaveBeenCalled()
    expect(stripe.createPayNowIntent).not.toHaveBeenCalled()
  })

  it('creates a Pay now intent for the row amount, records it, and returns its client secret', async () => {
    feeOf(db).amount_cents = 12345
    const res = await pay()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { clientSecret: 'pi_new_secret_x' } })
    expect(stripe.ensureHostCustomer).toHaveBeenCalledWith(db, expect.objectContaining({ id: HOST }))
    expect(stripe.findFeePaymentIntents).toHaveBeenCalledWith('cus_1', FEE)
    const [{ fee, customerId }] = stripe.createPayNowIntent.mock.calls[0]
    expect(customerId).toBe('cus_1')
    expect(fee).toMatchObject({ id: FEE, amount_cents: 12345, currency: 'EUR' })
    expect(feeOf(db)).toMatchObject({ status: 'outstanding', stripe_payment_intent_id: 'pi_new' })
  })

  it('a succeeded payment at Stripe settles the fee with no new intent: already_paid', async () => {
    stripe.findFeePaymentIntents.mockResolvedValue([{ id: 'pi_paid', status: 'succeeded', amount: 15000, metadata: { hire_fee_id: FEE, paid_via: 'host_paid' } }])
    const res = await pay()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { already_paid: true } })
    expect(feeOf(db)).toMatchObject({ status: 'charged', paid_via: 'host_paid', stripe_payment_intent_id: 'pi_paid' })
    expect(stripe.createPayNowIntent).not.toHaveBeenCalled()
    expect(notifyHireFeeCharged).toHaveBeenCalledTimes(1)
  })

  it("a succeeded automatic payment settles as 'auto'", async () => {
    stripe.findFeePaymentIntents.mockResolvedValue([{ id: 'pi_auto', status: 'succeeded', amount: 15000, metadata: { hire_fee_id: FEE } }])
    await pay()
    expect(feeOf(db)).toMatchObject({ status: 'charged', paid_via: 'auto', stripe_payment_intent_id: 'pi_auto' })
  })

  it('409 while a payment is processing; nothing cancelled or created', async () => {
    stripe.findFeePaymentIntents.mockResolvedValue([
      { id: 'pi_open', status: 'requires_payment_method', amount: 15000, metadata: {} },
      { id: 'pi_proc', status: 'processing', amount: 15000, metadata: {} },
    ])
    expect((await pay()).status).toBe(409)
    expect(stripe.cancelPaymentIntent).not.toHaveBeenCalled()
    expect(stripe.createPayNowIntent).not.toHaveBeenCalled()
  })

  it('cancels every open intent for the fee before creating the new one', async () => {
    stripe.findFeePaymentIntents.mockResolvedValue([
      { id: 'pi_a', status: 'requires_payment_method', amount: 15000, metadata: {} },
      { id: 'pi_b', status: 'requires_confirmation', amount: 15000, metadata: {} },
      { id: 'pi_c', status: 'requires_action', amount: 15000, metadata: {} },
      { id: 'pi_x', status: 'canceled', amount: 15000, metadata: {} },
    ])
    await pay()
    expect(stripe.cancelPaymentIntent.mock.calls.map((c) => c[0])).toEqual(['pi_a', 'pi_b', 'pi_c'])
    const lastCancel = Math.max(...stripe.cancelPaymentIntent.mock.invocationCallOrder)
    expect(stripe.createPayNowIntent.mock.invocationCallOrder[0]).toBeGreaterThan(lastCancel)
  })

  it('409 and nothing created when an open intent cannot be cancelled', async () => {
    stripe.findFeePaymentIntents.mockResolvedValue([{ id: 'pi_a', status: 'requires_action', amount: 15000, metadata: {} }])
    stripe.cancelPaymentIntent.mockResolvedValue(false)
    expect((await pay()).status).toBe(409)
    expect(stripe.createPayNowIntent).not.toHaveBeenCalled()
    expect(feeOf(db).stripe_payment_intent_id).toBe('pi_declined')
  })

  it('the fee claimed meanwhile (zero-row guarded update): the new intent is cancelled, 409, no client secret', async () => {
    stripe.createPayNowIntent.mockImplementation(async () => {
      feeOf(db).status = 'charging' // staff Retry now claimed it between our read and our write
      return { clientSecret: 'pi_new_secret_x', paymentIntentId: 'pi_new' }
    })
    const res = await pay()
    expect(res.status).toBe(409)
    expect(JSON.stringify(await res.json())).not.toContain('secret')
    expect(stripe.cancelPaymentIntent).toHaveBeenCalledWith('pi_new')
    expect(feeOf(db).stripe_payment_intent_id).toBe('pi_declined')
  })

  it('two Pay now calls race: the loser finds a different intent recorded, cancels its own, 409, no client secret', async () => {
    stripe.createPayNowIntent.mockImplementation(async () => {
      feeOf(db).stripe_payment_intent_id = 'pi_other' // the other tab recorded its intent first
      return { clientSecret: 'pi_new_secret_x', paymentIntentId: 'pi_new' }
    })
    const res = await pay()
    expect(res.status).toBe(409)
    expect(JSON.stringify(await res.json())).not.toContain('secret')
    expect(stripe.cancelPaymentIntent).toHaveBeenCalledWith('pi_new')
    expect(feeOf(db)).toMatchObject({ status: 'outstanding', stripe_payment_intent_id: 'pi_other' })
  })

  it('the same race on a row with no intent recorded yet', async () => {
    feeOf(db).stripe_payment_intent_id = null
    stripe.createPayNowIntent.mockImplementation(async () => {
      feeOf(db).stripe_payment_intent_id = 'pi_other'
      return { clientSecret: 'pi_new_secret_x', paymentIntentId: 'pi_new' }
    })
    expect((await pay()).status).toBe(409)
    expect(stripe.cancelPaymentIntent).toHaveBeenCalledWith('pi_new')
    expect(feeOf(db).stripe_payment_intent_id).toBe('pi_other')
  })

  it('a row with no intent recorded yet takes the new one', async () => {
    feeOf(db).stripe_payment_intent_id = null
    expect((await pay()).status).toBe(200)
    expect(feeOf(db).stripe_payment_intent_id).toBe('pi_new')
  })

  it('a succeeded payment on a row that left outstanding meanwhile: already_paid, logged for a person unless charged with it', async () => {
    stripe.findFeePaymentIntents.mockImplementation(async () => {
      feeOf(db).status = 'waived'
      return [{ id: 'pi_paid', status: 'succeeded', amount: 15000, metadata: { hire_fee_id: FEE, paid_via: 'host_paid' } }]
    })
    const res = await pay()
    expect(await res.json()).toEqual({ success: true, data: { already_paid: true } })
    expect(feeOf(db).status).toBe('waived')
    expect(logError).toHaveBeenCalledTimes(1)
  })

  it('the same, but the run already settled it with that intent: already_paid, nothing logged as an error', async () => {
    stripe.findFeePaymentIntents.mockImplementation(async () => {
      Object.assign(feeOf(db), { status: 'charged', stripe_payment_intent_id: 'pi_paid', paid_via: 'host_paid' })
      return [{ id: 'pi_paid', status: 'succeeded', amount: 15000, metadata: { hire_fee_id: FEE, paid_via: 'host_paid' } }]
    })
    expect(await (await pay()).json()).toEqual({ success: true, data: { already_paid: true } })
    expect(logError).not.toHaveBeenCalled()
  })

  it('a failed write cancels the new intent and returns no client secret', async () => {
    db = makeBillingDb({ errors: { host_hire_fees: { update: { message: 'boom', code: 'XX000' } } } })
    const res = await pay()
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('secret')
    expect(stripe.cancelPaymentIntent).toHaveBeenCalledWith('pi_new')
  })

  // ── HIREFEE.2: pay with the saved card, or keep a new card ──────────────
  describe('with { use_saved_card: true }', () => {
    const paySaved = () => pay(FEE, { use_saved_card: true })
    beforeEach(() => {
      stripe.createPayNowIntent.mockImplementation(async () => ({ clientSecret: 'pi_new_secret_x', paymentIntentId: 'pi_new' }))
    })

    it("creates the intent on the host's saved card and returns only the client secret, never the card id", async () => {
      const res = await paySaved()
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body).toEqual({ success: true, data: { clientSecret: 'pi_new_secret_x' } })
      expect(JSON.stringify(body)).not.toContain('pm_1')
      const [args] = stripe.createPayNowIntent.mock.calls[0]
      expect(args).toMatchObject({ customerId: 'cus_1', paymentMethodId: 'pm_1', saveCard: false })
      expect(args.fee).toMatchObject({ id: FEE, amount_cents: 15000 })
      expect(feeOf(db)).toMatchObject({ status: 'outstanding', stripe_payment_intent_id: 'pi_new' })
    })

    it.each([
      ['no saved card', { hire_payment_method_id: null }],
      ['a card but no consent', { hire_consent_at: null }],
    ])('409 no_saved_card with %s; nothing at Stripe, nothing written', async (_, over) => {
      Object.assign(hostOf(), over)
      const res = await paySaved()
      expect(res.status).toBe(409)
      expect((await res.json()).code).toBe('no_saved_card')
      expect(stripe.ensureHostCustomer).not.toHaveBeenCalled()
      expect(stripe.findFeePaymentIntents).not.toHaveBeenCalled()
      expect(stripe.createPayNowIntent).not.toHaveBeenCalled()
      expect(feeOf(db).stripe_payment_intent_id).toBe('pi_declined')
    })

    it('403 view_only under view-as; nothing at Stripe', async () => {
      session = viewAsSession()
      expect((await paySaved()).status).toBe(403)
      expect(stripe.createPayNowIntent).not.toHaveBeenCalled()
    })

    it('409 for a fee that is not outstanding', async () => {
      feeOf(db).status = 'charging'
      expect((await paySaved()).status).toBe(409)
      expect(stripe.createPayNowIntent).not.toHaveBeenCalled()
    })

    it('a succeeded payment at Stripe settles the fee: already_paid, no new intent', async () => {
      stripe.findFeePaymentIntents.mockResolvedValue([{ id: 'pi_paid', status: 'succeeded', amount: 15000, metadata: { hire_fee_id: FEE, paid_via: 'host_paid' } }])
      expect(await (await paySaved()).json()).toEqual({ success: true, data: { already_paid: true } })
      expect(stripe.createPayNowIntent).not.toHaveBeenCalled()
    })

    it('409 while a payment is processing', async () => {
      stripe.findFeePaymentIntents.mockResolvedValue([{ id: 'pi_proc', status: 'processing', amount: 15000, metadata: {} }])
      expect((await paySaved()).status).toBe(409)
      expect(stripe.createPayNowIntent).not.toHaveBeenCalled()
    })

    it('cancels open intents first; one that will not cancel is 409 and nothing is created', async () => {
      stripe.findFeePaymentIntents.mockResolvedValue([{ id: 'pi_a', status: 'requires_confirmation', amount: 15000, metadata: {} }])
      stripe.cancelPaymentIntent.mockResolvedValue(false)
      expect((await paySaved()).status).toBe(409)
      expect(stripe.createPayNowIntent).not.toHaveBeenCalled()
    })

    it('the guard loses: the new intent is cancelled, 409, no client secret or card id', async () => {
      stripe.createPayNowIntent.mockImplementation(async () => {
        feeOf(db).stripe_payment_intent_id = 'pi_other'
        return { clientSecret: 'pi_new_secret_x', paymentIntentId: 'pi_new' }
      })
      const res = await paySaved()
      expect(res.status).toBe(409)
      const text = JSON.stringify(await res.json())
      expect(text).not.toContain('secret')
      expect(text).not.toContain('pm_1')
      expect(stripe.cancelPaymentIntent).toHaveBeenCalledWith('pi_new')
    })
  })

  describe('with { save_card: true }', () => {
    it('creates the intent asking to keep the new card; no card id is returned', async () => {
      const res = await pay(FEE, { save_card: true })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ success: true, data: { clientSecret: 'pi_new_secret_x' } })
      const [args] = stripe.createPayNowIntent.mock.calls[0]
      expect(args).toMatchObject({ customerId: 'cus_1', paymentMethodId: null, saveCard: true })
    })

    it('works for a host with no card on file yet', async () => {
      Object.assign(hostOf(), { hire_payment_method_id: null, hire_consent_at: null })
      expect((await pay(FEE, { save_card: true })).status).toBe(200)
      expect(stripe.createPayNowIntent.mock.calls[0][0]).toMatchObject({ saveCard: true })
    })
  })

  it('no body (or an empty one) is a new card that is not kept', async () => {
    for (const body of [undefined, {}, { save_card: false }]) {
      stripe.createPayNowIntent.mockClear()
      feeOf(db).stripe_payment_intent_id = 'pi_declined'
      expect((await pay(FEE, body)).status).toBe(200)
      expect(stripe.createPayNowIntent.mock.calls[0][0]).toMatchObject({ paymentMethodId: null, saveCard: false })
    }
  })

  it.each([
    [{ use_saved_card: true, save_card: true }],
    [{ use_saved_card: 'yes' }],
    [{ save_card: 1 }],
    [{ payment_method: 'pm_evil' }],
  ])('400 for %j; nothing at Stripe', async (body) => {
    expect((await pay(FEE, body)).status).toBe(400)
    expect(stripe.findFeePaymentIntents).not.toHaveBeenCalled()
    expect(stripe.createPayNowIntent).not.toHaveBeenCalled()
  })
})
