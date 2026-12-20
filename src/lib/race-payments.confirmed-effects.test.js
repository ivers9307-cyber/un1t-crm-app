// EVENTSEQ.1 — what follows an ENTRY payment's status change, on either rail:
//   - the race_registered follow-up starts when the payment that completes
//     confirms the entry (never at registration, never twice, never for a
//     price-difference payment);
//   - an abandoned checkout gives a discounted entry's promo use back, once;
//   - a failed payment gives nothing back (the same payment can still complete).
// The real state machine and the real promo lib run over the schema-checked
// fake database; only the side-effect modules are mocked.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('./revolut', () => ({ createOrder: vi.fn(), getOrder: vi.fn() }))
vi.mock('./orders', () => ({ syncOrderFromRacePayment: vi.fn(async () => {}) }))
vi.mock('./contact-events', () => ({ emitEvent: vi.fn(async () => {}), applyTagRules: vi.fn(async () => {}), EVENT_TYPES: {} }))
vi.mock('./host-contact-list', () => ({ addEventAttendeesToHostList: vi.fn(async () => {}) }))
vi.mock('./sequences', () => ({
  triggerSequencesForOrderStatus: vi.fn(async () => {}),
  triggerSequencesForRaceRegistered: vi.fn(async () => {}),
}))
vi.mock('./log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('./race-gap-payment', async (orig) => ({
  ...(await orig()),
  completeGapPayment: vi.fn(async () => ({ applied: { status: 'completed' }, state_changed: true })),
}))

const { markRacePaymentStatus } = await import('./race-payments')
const { triggerSequencesForRaceRegistered } = await import('./sequences')
const { GAP_PAYMENT_KIND } = await import('./race-gap-payment')

const PAYMENT = {
  id: 'p1', race_event_id: 'e1', race_registration_id: 'r1', contact_id: 'c1', contact_email: 'runner@example.test',
  amount_cents: 2500, currency: 'EUR', status: 'pending', payment_provider: 'revolut', payment_provider_ref: 'ord-1',
}
const seed = ({ payment = {}, reg = {}, count = 2 } = {}) => createFakeDb({
  tables: {
    promo_codes: [{ id: 'pc1', location_id: 'L1', code: 'TEN', discount_type: 'fixed', discount_value: 1000, max_redemptions: 5, redeemed_count: count, active: true }],
    race_registrations: [{ id: 'r1', race_event_id: 'e1', team_id: 't1', status: 'pending_payment', promo_code_id: 'pc1', promo_discount_cents: 1000, ...reg }],
    race_payments: [{ ...PAYMENT, ...payment }],
  },
})
// What a webhook or the status page read before it judged: a copy of the row.
const read = (db) => ({ ...db.tables.race_payments[0], race: { location_id: 'L1' } })
const uses = (db) => db.tables.promo_codes[0].redeemed_count
const entry = (db) => db.tables.race_registrations[0]

beforeEach(() => vi.clearAllMocks())

describe('an entry payment completes: the race_registered follow-up starts once', () => {
  for (const rail of ['revolut', 'stripe_connect']) {
    it(`${rail}: the payment that confirms the entry starts it, with the registration id`, async () => {
      const db = seed({ payment: { payment_provider: rail } })
      const result = await markRacePaymentStatus({ db, payment: read(db), revolutState: 'completed', revolutAmount: 2500 })
      expect(result.applied).toMatchObject({ status: 'completed' })
      expect(entry(db).status).toBe('confirmed')
      expect(triggerSequencesForRaceRegistered).toHaveBeenCalledTimes(1)
      expect(triggerSequencesForRaceRegistered).toHaveBeenCalledWith('r1')
    })

    it(`${rail}: a webhook and the status page that both saw it pending start it once between them`, async () => {
      const db = seed({ payment: { payment_provider: rail } })
      const seenByWebhook = read(db)
      const seenByStatusPage = read(db)
      await Promise.all([
        markRacePaymentStatus({ db, payment: seenByWebhook, revolutState: 'completed', revolutAmount: 2500 }),
        markRacePaymentStatus({ db, payment: seenByStatusPage, revolutState: 'completed', revolutAmount: 2500 }),
      ])
      // ...and a late redelivery that reads the row as it now stands.
      await markRacePaymentStatus({ db, payment: read(db), revolutState: 'completed', revolutAmount: 2500 })
      expect(triggerSequencesForRaceRegistered).toHaveBeenCalledTimes(1)
    })
  }

  it('a completed payment keeps the entry\'s promo use', async () => {
    const db = seed()
    await markRacePaymentStatus({ db, payment: read(db), revolutState: 'completed', revolutAmount: 2500 })
    expect(uses(db)).toBe(2)
    expect(entry(db).promo_code_id).toBe('pc1')
  })

  it('an entry staff already confirmed by hand is not started again by its payment', async () => {
    const db = seed({ reg: { status: 'confirmed' } })
    await markRacePaymentStatus({ db, payment: read(db), revolutState: 'completed', revolutAmount: 2500 })
    expect(triggerSequencesForRaceRegistered).not.toHaveBeenCalled()
  })

  it('an entry cancelled before its payment landed starts nothing', async () => {
    const db = seed({ reg: { status: 'cancelled' } })
    await markRacePaymentStatus({ db, payment: read(db), revolutState: 'completed', revolutAmount: 2500 })
    expect(entry(db).status).toBe('cancelled')
    expect(triggerSequencesForRaceRegistered).not.toHaveBeenCalled()
  })

  it('a price-difference payment completing starts nothing', async () => {
    const db = seed({ payment: { kind: GAP_PAYMENT_KIND }, reg: { status: 'confirmed' } })
    await markRacePaymentStatus({ db, payment: read(db), revolutState: 'completed', revolutAmount: 2500 })
    expect(triggerSequencesForRaceRegistered).not.toHaveBeenCalled()
  })

  it('a follow-up that throws never fails the payment', async () => {
    triggerSequencesForRaceRegistered.mockRejectedValueOnce(new Error('boom'))
    const db = seed()
    const result = await markRacePaymentStatus({ db, payment: read(db), revolutState: 'completed', revolutAmount: 2500 })
    expect(result).toMatchObject({ state_changed: true })
  })
})

describe('an entry checkout is abandoned: the promo use comes back once', () => {
  for (const rail of ['revolut', 'stripe_connect']) {
    it(`${rail}: two observers of the same cancelled checkout give back one use`, async () => {
      const db = seed({ payment: { payment_provider: rail } })
      const a = read(db)
      const b = read(db)
      await Promise.all([
        markRacePaymentStatus({ db, payment: a, revolutState: 'cancelled', revolutAmount: null }),
        markRacePaymentStatus({ db, payment: b, revolutState: 'cancelled', revolutAmount: null }),
      ])
      await markRacePaymentStatus({ db, payment: read(db), revolutState: 'cancelled', revolutAmount: null })
      expect(db.tables.race_payments[0].status).toBe('abandoned')
      expect(uses(db)).toBe(1)
      expect(entry(db).promo_code_id).toBeNull()
      expect(entry(db).promo_discount_cents).toBe(1000)
      expect(triggerSequencesForRaceRegistered).not.toHaveBeenCalled()
    })
  }

  it('an entry with no code changes no count', async () => {
    const db = seed({ reg: { promo_code_id: null, promo_discount_cents: null } })
    await markRacePaymentStatus({ db, payment: read(db), revolutState: 'cancelled', revolutAmount: null })
    expect(uses(db)).toBe(2)
  })

  it('an abandoned price-difference link leaves the confirmed entry\'s use alone', async () => {
    const db = seed({ payment: { kind: GAP_PAYMENT_KIND }, reg: { status: 'confirmed' } })
    await markRacePaymentStatus({ db, payment: read(db), revolutState: 'cancelled', revolutAmount: null })
    expect(uses(db)).toBe(2)
    expect(entry(db).promo_code_id).toBe('pc1')
  })

  it('a release that cannot be read never fails the status change', async () => {
    const db = createFakeDb({
      tables: { promo_codes: [], race_registrations: [], race_payments: [{ ...PAYMENT }] },
      errors: { race_registrations: { select: { message: 'boom' } } },
    })
    const result = await markRacePaymentStatus({ db, payment: read(db), revolutState: 'cancelled', revolutAmount: null })
    expect(result).toMatchObject({ state_changed: true })
  })
})

describe('an entry payment fails: the use is held', () => {
  it('a failed payment gives nothing back, and the same payment completing later still finds its use counted', async () => {
    const db = seed()
    await markRacePaymentStatus({ db, payment: read(db), revolutState: 'failed', revolutAmount: null })
    expect(db.tables.race_payments[0].status).toBe('failed')
    expect(uses(db)).toBe(2)
    expect(entry(db).promo_code_id).toBe('pc1')
    await markRacePaymentStatus({ db, payment: read(db), revolutState: 'completed', revolutAmount: 2500 })
    expect(entry(db).status).toBe('confirmed')
    expect(uses(db)).toBe(2)
    expect(triggerSequencesForRaceRegistered).toHaveBeenCalledTimes(1)
  })
})
