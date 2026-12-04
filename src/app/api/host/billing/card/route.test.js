// HIREFEE.1 — POST /api/host/billing/card: save the card from a finished
// SetupIntent with the host's standing consent. Only the host's own card and
// consent fields change; no fee row is touched and nothing is charged.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { HIRE_CONSENT_VERSION } from '@/lib/host-hire-fee'
import { makeBillingDb, hostSession, viewAsSession, jsonPost, HOST, HOST2 } from '@/lib/host-billing.test-helpers'

let session
let db
vi.mock('@/lib/host-auth', () => ({ getCurrentHost: vi.fn(async () => session) }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/host-hire-stripe', () => ({ readSetupIntentCard: vi.fn(), detachReplacedCard: vi.fn() }))

const { readSetupIntentCard, detachReplacedCard } = await import('@/lib/host-hire-stripe')
const { POST } = await import('./route.js')
const post = (body) => POST(jsonPost('/api/host/billing/card', body), {})
const NEW_CARD = { paymentMethodId: 'pm_new', brand: 'mastercard', last4: '4444', expMonth: 3, expYear: 2031 }
const hostOf = (id = HOST) => db.tables.event_hosts.find((h) => h.id === id)

beforeEach(() => {
  vi.clearAllMocks()
  session = hostSession()
  db = makeBillingDb()
  readSetupIntentCard.mockResolvedValue(NEW_CARD)
  detachReplacedCard.mockResolvedValue('detached')
})

describe('POST /api/host/billing/card', () => {
  it('401 without a host session', async () => {
    session = null
    expect((await post({ setup_intent_id: 'seti_1', consent: true })).status).toBe(401)
  })

  it('403 view_only under view-as: staff can never give consent', async () => {
    session = viewAsSession()
    const res = await post({ setup_intent_id: 'seti_1', consent: true })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ success: false, error: 'view_only' })
    expect(readSetupIntentCard).not.toHaveBeenCalled()
    expect(hostOf().hire_payment_method_id).toBe('pm_1')
  })

  it.each([[{ setup_intent_id: 'seti_1' }], [{ setup_intent_id: 'seti_1', consent: false }], [{ setup_intent_id: 'seti_1', consent: 'true' }], [{ setup_intent_id: 'pi_1', consent: true }], [{ consent: true }]])(
    '400 for %j, and Stripe is not asked',
    async (body) => {
      expect((await post(body)).status).toBe(400)
      expect(readSetupIntentCard).not.toHaveBeenCalled()
    },
  )

  it("409 when the SetupIntent is not this host's succeeded card", async () => {
    readSetupIntentCard.mockResolvedValue(null)
    const res = await post({ setup_intent_id: 'seti_1', consent: true })
    expect(res.status).toBe(409)
    expect(readSetupIntentCard).toHaveBeenCalledWith('seti_1', 'cus_1')
    expect(hostOf().hire_payment_method_id).toBe('pm_1')
  })

  it('409 when Stripe does not know the SetupIntent id', async () => {
    readSetupIntentCard.mockRejectedValue(Object.assign(new Error('No such setupintent'), { type: 'StripeInvalidRequestError' }))
    expect((await post({ setup_intent_id: 'seti_nope', consent: true })).status).toBe(409)
  })

  it('409 when the host has no Stripe customer yet (no SetupIntent can be theirs)', async () => {
    hostOf().stripe_customer_id = null
    expect((await post({ setup_intent_id: 'seti_1', consent: true })).status).toBe(409)
    expect(readSetupIntentCard).not.toHaveBeenCalled()
  })

  it('saves the card and the consent (time, version, the host user), and nothing else', async () => {
    const feesBefore = JSON.stringify(db.tables.host_hire_fees)
    const otherBefore = JSON.stringify(hostOf(HOST2))
    const res = await post({ setup_intent_id: 'seti_1', consent: true })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ success: true, data: { card: { brand: 'mastercard', last4: '4444', exp_month: 3, exp_year: 2031 } } })
    expect(hostOf()).toMatchObject({
      hire_payment_method_id: 'pm_new', hire_card_brand: 'mastercard', hire_card_last4: '4444',
      hire_card_exp_month: 3, hire_card_exp_year: 2031,
      hire_consent_version: HIRE_CONSENT_VERSION, hire_consent_by: session.authUserId,
    })
    expect(Date.parse(hostOf().hire_consent_at)).toBeGreaterThan(Date.parse('2026-11-01T10:00:00.000Z'))
    expect(body.data.consent_at).toBe(hostOf().hire_consent_at)
    expect(JSON.stringify(db.tables.host_hire_fees)).toBe(feesBefore)
    expect(JSON.stringify(hostOf(HOST2))).toBe(otherBefore)
    const writes = db.calls.filter((c) => c.op !== 'select')
    expect(writes.map((c) => c.table)).toEqual(['event_hosts'])
    expect(writes[0].filters).toContainEqual({ column: 'id', op: 'eq', value: HOST })
  })

  // HIREFEE.2 — the replaced card is detached at Stripe, after the write.
  it('detaches the replaced card only after the new one is saved', async () => {
    let cardAtDetach
    detachReplacedCard.mockImplementation(async () => { cardAtDetach = hostOf().hire_payment_method_id; return 'detached' })
    expect((await post({ setup_intent_id: 'seti_1', consent: true })).status).toBe(200)
    expect(detachReplacedCard).toHaveBeenCalledTimes(1)
    expect(detachReplacedCard).toHaveBeenCalledWith(db, { hostId: HOST, oldPaymentMethodId: 'pm_1', newPaymentMethodId: 'pm_new' })
    expect(cardAtDetach).toBe('pm_new')
  })

  it('a detach that fails never fails the save', async () => {
    detachReplacedCard.mockResolvedValue('failed')
    expect((await post({ setup_intent_id: 'seti_1', consent: true })).status).toBe(200)
    expect(hostOf().hire_payment_method_id).toBe('pm_new')
  })

  it('nothing is detached when the card is not verified or the write fails', async () => {
    readSetupIntentCard.mockResolvedValue(null)
    expect((await post({ setup_intent_id: 'seti_1', consent: true })).status).toBe(409)
    readSetupIntentCard.mockResolvedValue(NEW_CARD)
    db = makeBillingDb({ errors: { event_hosts: { update: { message: 'boom', code: 'XX000' } } } })
    await post({ setup_intent_id: 'seti_1', consent: true }).catch(() => null)
    expect(detachReplacedCard).not.toHaveBeenCalled()
  })
})
