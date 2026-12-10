// PACKCONVERT.1 — "bought a class pack" has one definition, read by the
// audience filter (audience-fact-loaders.js) and by the pipeline boards
// (membership/reads/un1t-online-shape.js, pipeline-pack-purchases.js).
import { describe, it, expect } from 'vitest'
import { isPaidPack, isClassPackPurchase, isClassPackOffer, MIN_PACK_CLASSES } from './pack-purchase-rules.js'

const products = new Map([
  ['p-20', { un1t_id: 'p-20', type: 'one_time', price_cents: 40000, credits_per_period: 20 }],
  ['p-5', { un1t_id: 'p-5', type: 'one_time', price_cents: 12500, credits_per_period: 5 }],
  ['p-1', { un1t_id: 'p-1', type: 'one_time', price_cents: 2600, credits_per_period: 1 }],
  ['p-free-trial', { un1t_id: 'p-free-trial', type: 'one_time', price_cents: 0, credits_per_period: 3 }],
  ['p-paid-trial', { un1t_id: 'p-paid-trial', type: 'one_time', price_cents: 3900, credits_per_period: -1 }],
  ['p-no-size', { un1t_id: 'p-no-size', type: 'one_time', price_cents: 9900, credits_per_period: null }],
])
const paidTrials = new Set(['p-paid-trial'])
const tx = (product_id, over = {}) => ({ product_id, product_type: 'pack', amount_cents: 40000, refunded: false, ...over })

describe('isClassPackPurchase', () => {
  it('five classes or more', () => {
    expect(MIN_PACK_CLASSES).toBe(5)
    expect(isClassPackPurchase(tx('p-20'), products, paidTrials)).toBe(true)
    expect(isClassPackPurchase(tx('p-5'), products, paidTrials)).toBe(true)
  })
  it('a single class credit is a paid pack-type purchase but not a class pack', () => {
    expect(isPaidPack(tx('p-1'), products, paidTrials)).toBe(true)
    expect(isClassPackPurchase(tx('p-1'), products, paidTrials)).toBe(false)
  })
  it('a paid trial is never a pack, and neither is a free one', () => {
    expect(isClassPackPurchase(tx('p-paid-trial', { amount_cents: 3900 }), products, paidTrials)).toBe(false)
    expect(isClassPackPurchase(tx('p-free-trial', { amount_cents: 0 }), products, paidTrials)).toBe(false)
    // the old free trial sold under today's paid-trial product id: €0, a trial
    expect(isClassPackPurchase(tx('p-paid-trial', { amount_cents: 0 }), products, paidTrials)).toBe(false)
  })
  it('free credits and a refunded pack are not a purchase', () => {
    expect(isClassPackPurchase(tx('p-20', { amount_cents: 0 }), products, paidTrials)).toBe(false)
    expect(isClassPackPurchase(tx('p-20', { amount_cents: null }), products, paidTrials)).toBe(false)
    expect(isClassPackPurchase(tx('p-20', { refunded: true }), products, paidTrials)).toBe(false)
    expect(isClassPackPurchase(tx('p-20', { product_type: 'subscription' }), products, paidTrials)).toBe(false)
  })
  it('a size that cannot be read counts by default (the audience rule keeps a buyer out of a send)', () => {
    expect(isClassPackPurchase(tx('p-gone'), products, paidTrials)).toBe(true)
    expect(isClassPackPurchase(tx('p-no-size'), products, paidTrials)).toBe(true)
  })
  it('and does not count when the caller must be sure (a board never moves anyone on an unknown)', () => {
    const sure = { unknownSizeCounts: false }
    expect(isClassPackPurchase(tx('p-gone'), products, paidTrials, sure)).toBe(false)
    expect(isClassPackPurchase(tx('p-no-size'), products, paidTrials, sure)).toBe(false)
    expect(isClassPackPurchase(tx('p-20'), products, paidTrials, sure)).toBe(true)
    expect(isClassPackPurchase(tx('p-1'), products, paidTrials, sure)).toBe(false)
    expect(isClassPackPurchase(tx('p-paid-trial', { amount_cents: 3900 }), products, paidTrials, sure)).toBe(false)
  })
})

describe('isClassPackOffer', () => {
  it('the offers page category class_pack, on the joined row or a bare category', () => {
    expect(isClassPackOffer({ sale_offers: { category: 'class_pack' } })).toBe(true)
    expect(isClassPackOffer({ sale_offers: { category: 'membership' } })).toBe(false)
    expect(isClassPackOffer({ sale_offers: { category: 'gift_card' } })).toBe(false)
    expect(isClassPackOffer({ sale_offers: null })).toBe(false)
    expect(isClassPackOffer({})).toBe(false)
    expect(isClassPackOffer(null)).toBe(false)
  })
})
