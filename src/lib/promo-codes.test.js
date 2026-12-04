// Promo code validation + discount maths (EVENTS-PROMO.1).

import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { normalizeCode, computeDiscountCents, promoCodeError, claimPromoRedemption, releasePromoRedemption } from './promo-codes.js'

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
