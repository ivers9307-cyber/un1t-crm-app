// HIREFEE.1 — POST /api/host/billing/fees/[id]/pay/confirm: after Pay now,
// the server asks Stripe and moves outstanding → charged (host_paid) only for
// a succeeded intent of this host's customer for this fee, under a
// status-guarded update. Idempotent for the same intent; a succeeded payment
// on a row in any other state is left for a person (409, logged).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  makeBillingDb, hostSession, viewAsSession, jsonPost, params, feeOf, FEE, FEE2, HOST, HOST2,
} from '@/lib/host-billing.test-helpers'

let session
let db
vi.mock('@/lib/host-auth', () => ({ getCurrentHost: vi.fn(async () => session) }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/host-hire-stripe', () => ({
  retrievePaymentIntent: vi.fn(),
  findFeePaymentIntents: vi.fn(),
  cancelPaymentIntent: vi.fn(),
  chargeSavedCard: vi.fn(),
  readCustomerCard: vi.fn(),
  detachReplacedCard: vi.fn(),
  SAVE_CARD_FLAG: 'true',
}))
vi.mock('@/lib/host-hire-fee-notify', () => ({ notifyHireFeeCharged: vi.fn(async () => ({ sent: true })), notifyHireFeeOutstanding: vi.fn() }))

const { retrievePaymentIntent, findFeePaymentIntents, cancelPaymentIntent, readCustomerCard, detachReplacedCard } = await import('@/lib/host-hire-stripe')
const { HIRE_CONSENT_VERSION } = await import('@/lib/host-hire-fee')
const { notifyHireFeeCharged } = await import('@/lib/host-hire-fee-notify')
const { logError, logWarn } = await import('@/lib/log')
const { POST } = await import('./route.js')
const { PAY_NOW_CARD_SAVE_WINDOW_MS: CARD_SAVE_WINDOW_MS } = await import('@/lib/host-billing')
const confirm = (id = FEE, body = { payment_intent_id: 'pi_new' }) => POST(jsonPost(`/api/host/billing/fees/${id}/pay/confirm`, body), params(id))
const intent = (over = {}) => ({ id: 'pi_new', status: 'succeeded', amount: 15000, customer: 'cus_1', metadata: { hire_fee_id: FEE, paid_via: 'host_paid' }, ...over })

beforeEach(() => {
  vi.clearAllMocks()
  session = hostSession()
  db = makeBillingDb()
  feeOf(db).stripe_payment_intent_id = 'pi_new'
  retrievePaymentIntent.mockResolvedValue(intent())
  findFeePaymentIntents.mockResolvedValue([])
  cancelPaymentIntent.mockResolvedValue(true)
  detachReplacedCard.mockResolvedValue('detached')
})

describe('POST /api/host/billing/fees/[id]/pay/confirm', () => {
  it('401 without a host session', async () => {
    session = null
    expect((await confirm()).status).toBe(401)
  })

  it('403 view_only under view-as; nothing read at Stripe or written', async () => {
    session = viewAsSession()
    const res = await confirm()
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ success: false, error: 'view_only' })
    expect(retrievePaymentIntent).not.toHaveBeenCalled()
    expect(feeOf(db).status).toBe('outstanding')
  })

  it("404 for another host's fee (even with a real succeeded intent for it) and for a malformed id", async () => {
    retrievePaymentIntent.mockResolvedValue(intent({ customer: 'cus_2', metadata: { hire_fee_id: FEE2, paid_via: 'host_paid' } }))
    for (const id of [FEE2, 'nope']) {
      const res = await confirm(id)
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ success: false, error: 'Not found' })
    }
    expect(retrievePaymentIntent).not.toHaveBeenCalled()
    expect(feeOf(db, FEE2).status).toBe('outstanding')
  })

  it.each([[{}], [{ payment_intent_id: 'seti_1' }], [{ payment_intent_id: 42 }]])('400 for %j', async (body) => {
    expect((await confirm(FEE, body)).status).toBe(400)
    expect(retrievePaymentIntent).not.toHaveBeenCalled()
  })

  it('marks the fee charged, host_paid, and tells the host', async () => {
    const res = await confirm()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { status: 'charged' } })
    expect(retrievePaymentIntent).toHaveBeenCalledWith('pi_new')
    expect(feeOf(db)).toMatchObject({ status: 'charged', paid_via: 'host_paid', stripe_payment_intent_id: 'pi_new', failure_code: null })
    expect(feeOf(db).charged_at).toBeTruthy()
    expect(notifyHireFeeCharged).toHaveBeenCalledTimes(1)
    expect(notifyHireFeeCharged.mock.calls[0][1].event).toMatchObject({ name: 'Winter Throwdown', race_date: '2026-12-12' })
  })

  it("an intent with no paid_via in its metadata settles as 'auto', like the other settle paths", async () => {
    retrievePaymentIntent.mockResolvedValue(intent({ metadata: { hire_fee_id: FEE } }))
    expect((await confirm()).status).toBe(200)
    expect(feeOf(db)).toMatchObject({ status: 'charged', paid_via: 'auto' })
  })

  it('after settling, cancels every other open intent for the fee', async () => {
    findFeePaymentIntents.mockResolvedValue([
      { id: 'pi_new', status: 'succeeded', amount: 15000, metadata: {} },
      { id: 'pi_open', status: 'requires_payment_method', amount: 15000, metadata: {} },
      { id: 'pi_act', status: 'requires_action', amount: 15000, metadata: {} },
      { id: 'pi_gone', status: 'canceled', amount: 15000, metadata: {} },
    ])
    expect((await confirm()).status).toBe(200)
    expect(findFeePaymentIntents).toHaveBeenCalledWith('cus_1', FEE)
    expect(cancelPaymentIntent.mock.calls.map((c) => c[0])).toEqual(['pi_open', 'pi_act'])
  })

  it('a cleanup that fails is logged and never fails the response', async () => {
    findFeePaymentIntents.mockResolvedValue([{ id: 'pi_open', status: 'requires_payment_method', amount: 15000, metadata: {} }])
    cancelPaymentIntent.mockResolvedValue(false)
    expect((await confirm()).status).toBe(200)
    expect(logWarn).toHaveBeenCalled()
    vi.clearAllMocks()
    feeOf(db).status = 'outstanding'
    retrievePaymentIntent.mockResolvedValue(intent())
    findFeePaymentIntents.mockRejectedValue(new Error('stripe down'))
    expect((await confirm()).status).toBe(200)
    expect(logWarn).toHaveBeenCalled()
  })

  it('no cleanup on the idempotent path (nothing was settled now)', async () => {
    Object.assign(feeOf(db), { status: 'charged', paid_via: 'host_paid' })
    await confirm()
    expect(findFeePaymentIntents).not.toHaveBeenCalled()
  })

  it('a notifier that throws never fails the response', async () => {
    notifyHireFeeCharged.mockRejectedValueOnce(new Error('postmark down'))
    const res = await confirm()
    expect(res.status).toBe(200)
    expect(feeOf(db).status).toBe('charged')
  })

  it.each(['processing', 'requires_payment_method', 'requires_action', 'canceled'])('409 for an intent that is %s; nothing written', async (status) => {
    retrievePaymentIntent.mockResolvedValue(intent({ status }))
    expect((await confirm()).status).toBe(409)
    expect(feeOf(db).status).toBe('outstanding')
    expect(notifyHireFeeCharged).not.toHaveBeenCalled()
  })

  it.each([
    ['another fee', intent({ metadata: { hire_fee_id: FEE2, paid_via: 'host_paid' } })],
    ['another customer', intent({ customer: 'cus_2' })],
    ['another customer (expanded)', intent({ customer: { id: 'cus_2' } })],
  ])('refuses an intent for %s; nothing written', async (_, pi) => {
    retrievePaymentIntent.mockResolvedValue(pi)
    expect((await confirm()).status).toBe(400)
    expect(feeOf(db).status).toBe('outstanding')
  })

  it('an expanded customer object of this host is accepted', async () => {
    retrievePaymentIntent.mockResolvedValue(intent({ customer: { id: 'cus_1' } }))
    expect((await confirm()).status).toBe(200)
  })

  it('an intent id Stripe does not know is refused', async () => {
    retrievePaymentIntent.mockRejectedValue(Object.assign(new Error('No such payment_intent'), { type: 'StripeInvalidRequestError' }))
    expect((await confirm()).status).toBe(400)
    expect(feeOf(db).status).toBe('outstanding')
  })

  it('idempotent: a row already charged with this same intent answers success, writes nothing, tells no one', async () => {
    Object.assign(feeOf(db), { status: 'charged', paid_via: 'host_paid', charged_at: '2026-12-10T13:00:00.000Z' })
    const res = await confirm()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { status: 'charged' } })
    expect(db.calls.filter((c) => c.op !== 'select')).toEqual([])
    expect(notifyHireFeeCharged).not.toHaveBeenCalled()
  })

  it.each([
    ['charged with another intent', { status: 'charged', stripe_payment_intent_id: 'pi_other' }],
    ['charging', { status: 'charging' }],
    ['waived', { status: 'waived' }],
  ])('a succeeded intent on a row %s: no write, logged, 409 for a person to look at', async (_, over) => {
    Object.assign(feeOf(db), over)
    const res = await confirm()
    expect(res.status).toBe(409)
    expect(db.calls.filter((c) => c.op !== 'select')).toEqual([])
    expect(logError).toHaveBeenCalledTimes(1)
    expect(notifyHireFeeCharged).not.toHaveBeenCalled()
  })

  it('zero-row guarded update because the run settled it with this intent meanwhile: success', async () => {
    retrievePaymentIntent.mockImplementation(async () => {
      Object.assign(feeOf(db), { status: 'charged', paid_via: 'host_paid', charged_at: new Date(Date.now() - 60_000).toISOString() })
      return intent()
    })
    const res = await confirm()
    expect(res.status).toBe(200)
    expect(notifyHireFeeCharged).not.toHaveBeenCalled()
    expect(logError).not.toHaveBeenCalled()
  })

  it('zero-row guarded update because the row moved to another state meanwhile: 409, logged', async () => {
    retrievePaymentIntent.mockImplementation(async () => {
      feeOf(db).status = 'waived'
      return intent()
    })
    const res = await confirm()
    expect(res.status).toBe(409)
    expect(feeOf(db).status).toBe('waived')
    expect(logError).toHaveBeenCalledTimes(1)
  })

  // ── HIREFEE.2: keep the new card the host asked to save ─────────────────
  describe('an intent that asked to keep the card', () => {
    const NEW_CARD = { paymentMethodId: 'pm_new', brand: 'mastercard', last4: '4444', expMonth: 3, expYear: 2031 }
    const saving = (over = {}) => intent({
      setup_future_usage: 'off_session', payment_method: 'pm_new',
      metadata: { hire_fee_id: FEE, paid_via: 'host_paid', save_card: 'true' }, ...over,
    })
    const hostOf = (id = HOST) => db.tables.event_hosts.find((h) => h.id === id)
    beforeEach(() => {
      retrievePaymentIntent.mockResolvedValue(saving())
      readCustomerCard.mockResolvedValue(NEW_CARD)
    })

    it('settles the fee, then makes the card the card on file with a fresh consent', async () => {
      const otherBefore = JSON.stringify(hostOf(HOST2))
      const res = await confirm()
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ success: true, data: { status: 'charged', card_saved: true } })
      expect(feeOf(db)).toMatchObject({ status: 'charged', paid_via: 'host_paid', stripe_payment_intent_id: 'pi_new' })
      expect(readCustomerCard).toHaveBeenCalledWith('pm_new', 'cus_1')
      expect(hostOf()).toMatchObject({
        hire_payment_method_id: 'pm_new', hire_card_brand: 'mastercard', hire_card_last4: '4444',
        hire_card_exp_month: 3, hire_card_exp_year: 2031,
        hire_consent_version: HIRE_CONSENT_VERSION, hire_consent_by: session.authUserId,
      })
      expect(Date.parse(hostOf().hire_consent_at)).toBeGreaterThan(Date.parse('2026-11-01T10:00:00.000Z'))
      expect(JSON.stringify(hostOf(HOST2))).toBe(otherBefore)
      const hostWrite = db.calls.find((c) => c.op !== 'select' && c.table === 'event_hosts')
      expect(hostWrite.filters).toContainEqual({ column: 'id', op: 'eq', value: HOST })
    })

    it('detaches the card it replaced, only after the new card is on file', async () => {
      let cardAtDetach
      detachReplacedCard.mockImplementation(async () => { cardAtDetach = hostOf().hire_payment_method_id; return 'detached' })
      expect((await confirm()).status).toBe(200)
      expect(detachReplacedCard).toHaveBeenCalledTimes(1)
      expect(detachReplacedCard).toHaveBeenCalledWith(db, { hostId: HOST, oldPaymentMethodId: 'pm_1', newPaymentMethodId: 'pm_new' })
      expect(cardAtDetach).toBe('pm_new')
    })

    it('a failed detach still answers card_saved true', async () => {
      detachReplacedCard.mockResolvedValue('failed')
      expect(await (await confirm()).json()).toEqual({ success: true, data: { status: 'charged', card_saved: true } })
    })

    it.each([
      ['no metadata flag', { metadata: { hire_fee_id: FEE, paid_via: 'host_paid' } }],
      ['no setup_future_usage', { setup_future_usage: null }],
      ['setup_future_usage on_session', { setup_future_usage: 'on_session' }],
      ['no payment method', { payment_method: null }],
    ])('does not save a card for an intent with %s', async (_, over) => {
      retrievePaymentIntent.mockResolvedValue(saving(over))
      const res = await confirm()
      expect(res.status).toBe(200)
      expect(readCustomerCard).not.toHaveBeenCalled()
      expect(hostOf().hire_payment_method_id).toBe('pm_1')
      const body = await res.json()
      expect(body.data.status).toBe('charged')
      if (over.payment_method === null) expect(body.data.card_saved).toBe(false)
      else expect(body.data.card_saved).toBeUndefined()
    })

    it("the browser's body cannot ask for a save: only the intent decides", async () => {
      retrievePaymentIntent.mockResolvedValue(intent())
      const res = await confirm(FEE, { payment_intent_id: 'pi_new', save_card: true })
      expect(res.status).toBe(200)
      expect(readCustomerCard).not.toHaveBeenCalled()
      expect(detachReplacedCard).not.toHaveBeenCalled()
      expect(hostOf().hire_payment_method_id).toBe('pm_1')
    })

    it.each([
      ['Stripe says it is not this customer\'s card', () => readCustomerCard.mockResolvedValue(null)],
      ['Stripe cannot be read', () => readCustomerCard.mockRejectedValue(new Error('stripe down'))],
    ])('when %s: the fee is still settled, the failure logged, card_saved false', async (_, arrange) => {
      arrange()
      const res = await confirm()
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ success: true, data: { status: 'charged', card_saved: false } })
      expect(feeOf(db).status).toBe('charged')
      expect(hostOf().hire_payment_method_id).toBe('pm_1')
      expect(logError).toHaveBeenCalledTimes(1)
      expect(detachReplacedCard).not.toHaveBeenCalled()
    })

    it('a failed card write never fails the payment: settled, logged, card_saved false', async () => {
      db = makeBillingDb({ errors: { event_hosts: { update: { message: 'boom', code: 'XX000' } } } })
      feeOf(db).stripe_payment_intent_id = 'pi_new'
      const res = await confirm()
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ success: true, data: { status: 'charged', card_saved: false } })
      expect(feeOf(db).status).toBe('charged')
      expect(logError).toHaveBeenCalledTimes(1)
      expect(detachReplacedCard).not.toHaveBeenCalled()
    })

    it('already charged with this intent (the run settled it first): the card is still saved', async () => {
      Object.assign(feeOf(db), { status: 'charged', paid_via: 'host_paid', charged_at: new Date(Date.now() - 60_000).toISOString() })
      const res = await confirm()
      expect(await res.json()).toEqual({ success: true, data: { status: 'charged', card_saved: true } })
      expect(hostOf().hire_payment_method_id).toBe('pm_new')
      expect(notifyHireFeeCharged).not.toHaveBeenCalled()
    })

    it('already charged and the card already on file (a second tap): nothing written', async () => {
      Object.assign(feeOf(db), { status: 'charged', paid_via: 'host_paid', charged_at: new Date(Date.now() - 60_000).toISOString() })
      hostOf().hire_payment_method_id = 'pm_new'
      const res = await confirm()
      expect(await res.json()).toEqual({ success: true, data: { status: 'charged', card_saved: true } })
      expect(db.calls.filter((c) => c.op !== 'select')).toEqual([])
      expect(detachReplacedCard).not.toHaveBeenCalled()
    })

    it('a replay after the save window: settled long ago, so no card, no consent stamp, nothing detached; card_saved false', async () => {
      const chargedAt = new Date(Date.now() - CARD_SAVE_WINDOW_MS - 60_000).toISOString()
      Object.assign(feeOf(db), { status: 'charged', paid_via: 'host_paid', charged_at: chargedAt })
      const before = JSON.stringify(hostOf())
      const res = await confirm()
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ success: true, data: { status: 'charged', card_saved: false } })
      expect(readCustomerCard).not.toHaveBeenCalled()
      expect(detachReplacedCard).not.toHaveBeenCalled()
      expect(JSON.stringify(hostOf())).toBe(before)
      expect(db.calls.filter((c) => c.op !== 'select')).toEqual([])
    })

    it('a replay with no charged time recorded is treated as outside the window', async () => {
      Object.assign(feeOf(db), { status: 'charged', paid_via: 'host_paid', charged_at: null })
      expect(await (await confirm()).json()).toEqual({ success: true, data: { status: 'charged', card_saved: false } })
      expect(hostOf().hire_payment_method_id).toBe('pm_1')
    })

    it('a fee that needs a person (409): no card is saved', async () => {
      feeOf(db).status = 'waived'
      expect((await confirm()).status).toBe(409)
      expect(readCustomerCard).not.toHaveBeenCalled()
      expect(hostOf().hire_payment_method_id).toBe('pm_1')
    })

    it('not paid yet: nothing saved', async () => {
      retrievePaymentIntent.mockResolvedValue(saving({ status: 'requires_action' }))
      expect((await confirm()).status).toBe(409)
      expect(readCustomerCard).not.toHaveBeenCalled()
    })
  })
})
