// HIREFEE.2 — POST /api/webhooks/stripe-platform: platform-account Stripe
// events. Only charge.refunded is acted on: Stripe's cumulative
// amount_refunded is recorded on the venue hire fee paid by that
// PaymentIntent, through the same guarded-upward write as the staff refund
// route. Signed for real with the platform secret; the database is the
// schema-checked fake. Fictional ids only.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import Stripe from 'stripe'
import { makeBillingDb, feeOf, FEE, FEE2 } from '@/lib/host-billing.test-helpers'

let db
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

const { logError, logWarn } = await import('@/lib/log')
const { POST } = await import('./route.js')

const SECRET = 'whsec_platform_test'
const stripe = new Stripe('sk_test_x')
const ENV = ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PLATFORM_WEBHOOK_SECRET']
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]))

const charge = (over = {}) => ({ id: 'ch_1', object: 'charge', payment_intent: 'pi_paid', amount: 15000, amount_refunded: 5000, ...over })
const event = (over = {}) => ({ id: 'evt_1', object: 'event', type: 'charge.refunded', data: { object: charge() }, ...over })
const deliver = (evt, { secret = SECRET, signature } = {}) => {
  const payload = JSON.stringify(evt)
  const sig = signature ?? stripe.webhooks.generateTestHeaderString({ payload, secret })
  return POST(new Request('http://localhost/api/webhooks/stripe-platform', {
    method: 'POST', headers: { 'stripe-signature': sig, 'content-type': 'application/json' }, body: payload,
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.STRIPE_SECRET_KEY = 'sk_test_x'
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_connect_test'
  process.env.STRIPE_PLATFORM_WEBHOOK_SECRET = SECRET
  db = makeBillingDb()
  Object.assign(feeOf(db), { status: 'charged', stripe_payment_intent_id: 'pi_paid', refunded_amount_cents: 0, refund_reason: null })
  Object.assign(feeOf(db, FEE2), { status: 'charged', stripe_payment_intent_id: 'pi_other', refunded_amount_cents: 0, refund_reason: null })
})
afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
})

describe('POST /api/webhooks/stripe-platform', () => {
  it('500 and a logged error when STRIPE_PLATFORM_WEBHOOK_SECRET is unset; nothing written (no fallback to the Connect secret)', async () => {
    delete process.env.STRIPE_PLATFORM_WEBHOOK_SECRET
    const res = await deliver(event(), { secret: 'whsec_connect_test' })
    expect(res.status).toBe(500)
    expect((await res.json()).success).toBe(false)
    expect(logError).toHaveBeenCalled()
    expect(feeOf(db).refunded_amount_cents).toBe(0)
    expect(db.calls).toHaveLength(0)
  })

  it('400 for a bad signature, or one made with the Connect secret; nothing read', async () => {
    expect((await deliver(event(), { signature: 't=1,v1=deadbeef' })).status).toBe(400)
    expect((await deliver(event(), { secret: 'whsec_connect_test' })).status).toBe(400)
    expect(db.calls).toHaveLength(0)
  })

  it("charge.refunded for a refund made in Stripe: the cumulative total and 'Refunded in Stripe'", async () => {
    const res = await deliver(event())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true })
    expect(feeOf(db)).toMatchObject({ status: 'charged', refunded_amount_cents: 5000, refund_reason: 'Refunded in Stripe' })
    expect(feeOf(db, FEE2).refunded_amount_cents).toBe(0)
  })

  it('a full refund marks the fee refunded, stamps the refund time and records the Stripe reason (the webhook raised the total)', async () => {
    feeOf(db).refund_reason = 'Event moved'
    expect((await deliver(event({ data: { object: charge({ amount_refunded: 15000 }) } }))).status).toBe(200)
    expect(feeOf(db)).toMatchObject({ id: FEE, status: 'refunded', refunded_amount_cents: 15000, refund_reason: 'Refunded in Stripe' })
    expect(feeOf(db).refunded_at).toEqual(expect.any(String))
  })

  it.each(['outstanding', 'charging', 'pending', 'retry_scheduled'])(
    'a refund on a %s fee (its charge not recorded yet): 500 and a warning so Stripe retries; nothing written',
    async (status) => {
      Object.assign(feeOf(db), { status })
      const res = await deliver(event())
      expect(res.status).toBe(500)
      expect((await res.json()).success).toBe(false)
      expect(logWarn).toHaveBeenCalled()
      expect(feeOf(db)).toMatchObject({ status, refunded_amount_cents: 0, refund_reason: null })
    },
  )

  it.each(['waived', 'skipped', 'refunded'])('a refund on a %s fee: 200, nothing written', async (status) => {
    Object.assign(feeOf(db), { status, refunded_amount_cents: status === 'refunded' ? 15000 : 0 })
    const before = JSON.stringify(feeOf(db))
    expect((await deliver(event())).status).toBe(200)
    expect(JSON.stringify(feeOf(db))).toBe(before)
  })

  it('redelivery and out-of-order delivery never lower or double the total', async () => {
    const later = event({ id: 'evt_2', data: { object: charge({ amount_refunded: 10000 }) } })
    expect((await deliver(later)).status).toBe(200)
    expect((await deliver(later)).status).toBe(200)
    expect((await deliver(event())).status).toBe(200) // the older 5000 event arrives last
    expect(feeOf(db)).toMatchObject({ status: 'charged', refunded_amount_cents: 10000 })
  })

  it('takes the PaymentIntent id from an expanded payment_intent object too', async () => {
    expect((await deliver(event({ data: { object: charge({ payment_intent: { id: 'pi_paid', object: 'payment_intent' } }) } }))).status).toBe(200)
    expect(feeOf(db).refunded_amount_cents).toBe(5000)
  })

  it('200 and nothing written for a charge no fee holds, a charge with no PaymentIntent, a connected-account event and any other type', async () => {
    const before = JSON.stringify(db.tables.host_hire_fees)
    for (const evt of [
      event({ data: { object: charge({ payment_intent: 'pi_someone_else' }) } }),
      event({ data: { object: charge({ payment_intent: null }) } }),
      event({ account: 'acct_host' }),
      event({ type: 'charge.succeeded' }),
      event({ type: 'charge.dispute.created' }),
    ]) {
      const res = await deliver(evt)
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ success: true })
    }
    expect(JSON.stringify(db.tables.host_hire_fees)).toBe(before)
  })

  it('a connected-account event is ignored before any read', async () => {
    expect((await deliver(event({ account: 'acct_host' }))).status).toBe(200)
    expect(db.calls).toHaveLength(0)
  })

  it('500 on a database error while recording, so Stripe retries', async () => {
    db = makeBillingDb({ errors: { host_hire_fees: { update: { message: 'down', code: 'XX000' } } } })
    Object.assign(feeOf(db), { status: 'charged', stripe_payment_intent_id: 'pi_paid', refunded_amount_cents: 0 })
    const res = await deliver(event())
    expect(res.status).toBe(500)
    expect((await res.json()).success).toBe(false)
    expect(logError).toHaveBeenCalled()
    db = makeBillingDb({ errors: { host_hire_fees: { select: { message: 'down', code: 'XX000' } } } })
    expect((await deliver(event())).status).toBe(500)
  })

  it('changes nothing but the fee row: no event, host or other table', async () => {
    const before = JSON.stringify({ e: db.tables.race_events, h: db.tables.event_hosts, l: db.tables.locations })
    await deliver(event())
    expect(JSON.stringify({ e: db.tables.race_events, h: db.tables.event_hosts, l: db.tables.locations })).toBe(before)
    expect(db.calls.every((c) => c.table === 'host_hire_fees')).toBe(true)
  })
})
