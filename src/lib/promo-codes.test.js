// Promo code validation + discount maths (EVENTS-PROMO.1).

import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { normalizeCode, computeDiscountCents, promoCodeError, claimPromoRedemption, releasePromoRedemption, releasePromoForEntry, entryEverPaid, releasePromoForDeletedEntry } from './promo-codes.js'

const NOW = 1_700_000_000_000

describe('normalizeCode', () => {
  it('trims + uppercases', () => {
    expect(normalizeCode('  earlybird ')).toBe('EARLYBIRD')
    expect(normalizeCode(null)).toBe('')
  })
})

describe('computeDiscountCents', () => {
  it('percent: floors to whole cents, capped at the order', () => {
    expect(computeDiscountCents({ discount_type: 'percent', discount_value: 20 }, 4500)).toBe(900)
    expect(computeDiscountCents({ discount_type: 'percent', discount_value: 33 }, 1001)).toBe(330) // floor(330.33)
    expect(computeDiscountCents({ discount_type: 'percent', discount_value: 100 }, 4500)).toBe(4500)
  })
  it('fixed: cents off, never more than the order', () => {
    expect(computeDiscountCents({ discount_type: 'fixed', discount_value: 1000 }, 4500)).toBe(1000)
    expect(computeDiscountCents({ discount_type: 'fixed', discount_value: 9999 }, 4500)).toBe(4500) // capped
  })
  it('never negative, zero order → zero, no code → zero', () => {
    expect(computeDiscountCents({ discount_type: 'fixed', discount_value: 500 }, 0)).toBe(0)
    expect(computeDiscountCents(null, 4500)).toBe(0)
    expect(computeDiscountCents({ discount_type: 'percent', discount_value: -5 }, 4500)).toBe(0)
  })
})

describe('promoCodeError', () => {
  const base = { active: true, event_id: null, member_only: false, max_redemptions: null, redeemed_count: 0, expires_at: null }

  it('accepts a valid global code', () => {
    expect(promoCodeError(base, { eventId: 'ev1', nowMs: NOW })).toBeNull()
  })
  it('rejects a missing/inactive/expired code', () => {
    expect(promoCodeError(null, {})).toMatch(/valid/)
    expect(promoCodeError({ ...base, active: false }, { nowMs: NOW })).toMatch(/active/)
    expect(promoCodeError({ ...base, expires_at: '2020-01-01T00:00:00Z' }, { nowMs: NOW })).toMatch(/expired/)
  })
  it('enforces event scope (event_id set → must match)', () => {
    expect(promoCodeError({ ...base, event_id: 'ev1' }, { eventId: 'ev2', nowMs: NOW })).toMatch(/this event/)
    expect(promoCodeError({ ...base, event_id: 'ev1' }, { eventId: 'ev1', nowMs: NOW })).toBeNull()
  })
  it('enforces member_only against a non-member order', () => {
    expect(promoCodeError({ ...base, member_only: true }, { eventId: 'ev1', nowMs: NOW, isMemberOrder: false })).toMatch(/members only/)
    expect(promoCodeError({ ...base, member_only: true }, { eventId: 'ev1', nowMs: NOW, isMemberOrder: true })).toBeNull()
  })
  it('pre-checks the redemption cap', () => {
    expect(promoCodeError({ ...base, max_redemptions: 10, redeemed_count: 10 }, { eventId: 'ev1', nowMs: NOW })).toMatch(/limit/)
    expect(promoCodeError({ ...base, max_redemptions: 10, redeemed_count: 9 }, { eventId: 'ev1', nowMs: NOW })).toBeNull()
  })
})

// The cap is enforced by the claim: one conditional update per redemption.
describe('claimPromoRedemption / releasePromoRedemption', () => {
  const CODE = { id: 'pc1', location_id: 'L1', code: 'FREE', discount_type: 'percent', discount_value: 100, max_redemptions: 1, redeemed_count: 0, member_only: false, expires_at: null, active: true, event_id: null }
  const seed = (over = {}) => createFakeDb({ tables: { promo_codes: [{ ...CODE, ...over }] } })
  const stored = (db) => db.tables.promo_codes[0]

  it('five registrations at once on a code with one use left: exactly one claims it', async () => {
    const db = seed()
    const results = await Promise.all(Array.from({ length: 5 }, () => claimPromoRedemption(db, { ...CODE })))
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok).every((r) => r.error === 'That code has reached its limit.')).toBe(true)
    expect(stored(db).redeemed_count).toBe(1)
  })

  it('a stale snapshot never claims past the cap', async () => {
    const db = seed({ max_redemptions: 3, redeemed_count: 3 })
    const res = await claimPromoRedemption(db, { ...CODE, max_redemptions: 3, redeemed_count: 2 })
    expect(res).toMatchObject({ ok: false, error: 'That code has reached its limit.' })
    expect(stored(db).redeemed_count).toBe(3)
  })

  it('a code switched off since it was read is refused on the fresh read', async () => {
    const db = seed({ max_redemptions: 5, redeemed_count: 1, active: false })
    const res = await claimPromoRedemption(db, { ...CODE, max_redemptions: 5, redeemed_count: 0 })
    expect(res).toMatchObject({ ok: false, error: 'That code is no longer active.' })
    expect(stored(db).redeemed_count).toBe(1)
  })

  it('an unlimited code counts every one of several claims made at once', async () => {
    const db = seed({ max_redemptions: null })
    const results = await Promise.all(Array.from({ length: 4 }, () => claimPromoRedemption(db, { ...CODE, max_redemptions: null })))
    expect(results.every((r) => r.ok)).toBe(true)
    expect(stored(db).redeemed_count).toBe(4)
  })

  it('a failed write refuses a capped code and lets an unlimited one through uncounted', async () => {
    const failing = (over) => createFakeDb({ tables: { promo_codes: [{ ...CODE, ...over }] }, errors: { promo_codes: { update: { message: 'boom' } } } })
    expect(await claimPromoRedemption(failing({}), { ...CODE })).toMatchObject({ ok: false, unavailable: true })
    expect(await claimPromoRedemption(failing({ max_redemptions: null }), { ...CODE, max_redemptions: null })).toMatchObject({ ok: true, counted: false })
  })

  it('release gives the use back, and never goes below zero', async () => {
    const db = seed({ redeemed_count: 1 })
    expect(await releasePromoRedemption(db, 'pc1')).toMatchObject({ ok: true })
    expect(stored(db).redeemed_count).toBe(0)
    expect(await releasePromoRedemption(db, 'pc1')).toMatchObject({ ok: true })
    expect(stored(db).redeemed_count).toBe(0)
    // The freed use can be claimed again.
    expect((await claimPromoRedemption(db, { ...CODE })).ok).toBe(true)
  })
})

// EVENTSEQ.1 — the use of a code is given back when the discounted entry was
// never paid for and is not kept. The registration row is the marker: its
// promo_code_id is cleared by a conditional update, and only the caller whose
// update landed gives the use back.
describe('releasePromoForEntry: an unpaid entry that is not kept gives its use back once', () => {
  const CODE = { id: 'pc1', location_id: 'L1', code: 'TEN', discount_type: 'fixed', discount_value: 1000, max_redemptions: 5, redeemed_count: 3, member_only: false, expires_at: null, active: true, event_id: null }
  const REG = { id: 'r1', race_event_id: 'e1', team_id: 't1', status: 'pending_payment', promo_code_id: 'pc1', promo_discount_cents: 1000 }
  const seed = ({ reg = {}, payments = [], errors } = {}) => createFakeDb({
    tables: { promo_codes: [{ ...CODE }], race_registrations: [{ ...REG, ...reg }], race_payments: payments },
    ...(errors ? { errors } : {}),
  })
  const count = (db) => db.tables.promo_codes[0].redeemed_count
  const entry = (db) => db.tables.race_registrations[0]

  it('gives the use back, clears the code from the entry and keeps the discount on record', async () => {
    const db = seed()
    expect(await releasePromoForEntry(db, 'r1')).toMatchObject({ ok: true, released: true })
    expect(count(db)).toBe(2)
    expect(entry(db).promo_code_id).toBeNull()
    expect(entry(db).promo_discount_cents).toBe(1000)
  })

  it('two observers at once give back one use, never two', async () => {
    const db = seed()
    const results = await Promise.all([releasePromoForEntry(db, 'r1'), releasePromoForEntry(db, 'r1'), releasePromoForEntry(db, 'r1')])
    expect(results.filter((r) => r.released)).toHaveLength(1)
    expect(results.every((r) => r.ok)).toBe(true)
    expect(count(db)).toBe(2)
  })

  it('a second release of the same entry changes nothing: the count never drops below the uses really held', async () => {
    const db = seed()
    await releasePromoForEntry(db, 'r1')
    expect(await releasePromoForEntry(db, 'r1')).toMatchObject({ ok: true, released: false })
    expect(count(db)).toBe(2)
  })

  it('an entry with no code, or no such entry, releases nothing', async () => {
    const db = seed({ reg: { promo_code_id: null } })
    expect(await releasePromoForEntry(db, 'r1')).toMatchObject({ ok: true, released: false })
    expect(await releasePromoForEntry(db, 'nope')).toMatchObject({ ok: true, released: false })
    expect(count(db)).toBe(3)
  })

  it('a confirmed entry keeps its use', async () => {
    const db = seed({ reg: { status: 'confirmed' } })
    expect(await releasePromoForEntry(db, 'r1')).toMatchObject({ ok: true, released: false })
    expect(count(db)).toBe(3)
    expect(entry(db).promo_code_id).toBe('pc1')
  })

  it('an entry that was ever paid keeps its use, whatever its status reads now (completed, or refunded since)', async () => {
    for (const status of ['completed', 'refunded']) {
      const db = seed({ reg: { status: 'cancelled' }, payments: [{ id: 'p1', race_registration_id: 'r1', race_event_id: 'e1', status, completed_at: '2026-12-01T10:00:00Z', amount_cents: 2500 }] })
      expect(await releasePromoForEntry(db, 'r1', { status: 'cancelled' })).toMatchObject({ ok: true, released: false })
      expect(count(db)).toBe(3)
      expect(entry(db).promo_code_id).toBe('pc1')
    }
  })

  it('an entry cancelled before it was paid gives its use back', async () => {
    const db = seed({ reg: { status: 'cancelled' }, payments: [{ id: 'p1', race_registration_id: 'r1', race_event_id: 'e1', status: 'pending', completed_at: null, amount_cents: 2500 }] })
    expect(await releasePromoForEntry(db, 'r1', { status: 'cancelled' })).toMatchObject({ ok: true, released: true })
    expect(count(db)).toBe(2)
  })

  it('the status named is the status the row must hold: a row that moved on is left alone', async () => {
    const db = seed({ reg: { status: 'cancelled' } })
    expect(await releasePromoForEntry(db, 'r1')).toMatchObject({ ok: true, released: false })
    expect(count(db)).toBe(3)
  })

  it('an unreadable payments read releases nothing', async () => {
    const db = seed({ errors: { race_payments: { select: { message: 'boom' } } } })
    expect(await releasePromoForEntry(db, 'r1')).toMatchObject({ ok: false })
    expect(count(db)).toBe(3)
    expect(entry(db).promo_code_id).toBe('pc1')
  })

  it('a count that could not be written puts the code back on the entry, so a later observer can try again', async () => {
    const db = seed({ errors: { promo_codes: { update: { message: 'boom' } } } })
    expect(await releasePromoForEntry(db, 'r1')).toMatchObject({ ok: false })
    expect(count(db)).toBe(3)
    expect(entry(db).promo_code_id).toBe('pc1')
  })
})

// EVENTSEQ.1 — an unpaid entry that is DELETED: the delete itself is the
// marker (only one deleter gets the row back), so the use is given back from
// the row the delete returned, never before it.
describe('releasePromoForDeletedEntry: the use of an entry the delete returned', () => {
  const seed = ({ payments = [], errors } = {}) => createFakeDb({
    tables: { promo_codes: [{ id: 'pc1', location_id: 'L1', code: 'TEN', discount_type: 'fixed', discount_value: 1000, max_redemptions: 5, redeemed_count: 3, active: true }], race_payments: payments },
    ...(errors ? { errors } : {}),
  })
  const count = (db) => db.tables.promo_codes[0].redeemed_count
  const GONE = { id: 'r1', promo_code_id: 'pc1' }
  const UNPAID = { ok: true, paid: false }

  it('entryEverPaid: a payment with a completed_at is paid, a pending one is not, a failed read says so', async () => {
    const pay = (over) => ({ id: 'p1', race_event_id: 'e1', race_registration_id: 'r1', amount_cents: 1500, status: 'pending', completed_at: null, ...over })
    expect(await entryEverPaid(seed({ payments: [pay()] }), 'r1')).toEqual({ ok: true, paid: false })
    expect(await entryEverPaid(seed({ payments: [pay({ status: 'refunded', completed_at: '2026-12-01T10:00:00Z' })] }), 'r1')).toEqual({ ok: true, paid: true })
    expect(await entryEverPaid(seed({ errors: { race_payments: { select: { message: 'boom' } } } }), 'r1')).toMatchObject({ ok: false })
  })

  it('an unpaid pending entry that was deleted gives its use back', async () => {
    const db = seed()
    expect(await releasePromoForDeletedEntry(db, GONE, { statusBefore: 'pending_payment', paid: UNPAID })).toMatchObject({ ok: true, released: true })
    expect(count(db)).toBe(2)
  })

  it('no row came back from the delete (it failed, or someone else deleted it): nothing is given back', async () => {
    const db = seed()
    expect(await releasePromoForDeletedEntry(db, null, { statusBefore: 'pending_payment', paid: UNPAID })).toMatchObject({ ok: true, released: false })
    expect(count(db)).toBe(3)
  })

  it('a deleted row that no longer named a code (already released) gives nothing back', async () => {
    const db = seed()
    await releasePromoForDeletedEntry(db, { id: 'r1', promo_code_id: null }, { statusBefore: 'pending_payment', paid: UNPAID })
    expect(count(db)).toBe(3)
  })

  it('a paid entry, an entry that was not pending, or a paid check that was not made or failed: the use is kept', async () => {
    const db = seed()
    await releasePromoForDeletedEntry(db, GONE, { statusBefore: 'pending_payment', paid: { ok: true, paid: true } })
    await releasePromoForDeletedEntry(db, GONE, { statusBefore: 'cancelled', paid: UNPAID })
    await releasePromoForDeletedEntry(db, GONE, { statusBefore: 'pending_payment', paid: { ok: false, error: { message: 'boom' } } })
    await releasePromoForDeletedEntry(db, GONE, { statusBefore: 'pending_payment' })
    expect(count(db)).toBe(3)
  })
})
