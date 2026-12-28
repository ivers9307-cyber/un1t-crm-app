import { describe, it, expect } from 'vitest'
import { eurosToCents, buildRenewalConfig, readRenewalConfig, priceForJoiner, decideRenewalPrice } from './renewal-price-rules'

const T1 = '2027-01-01T10:00:00.000Z'
const T2 = '2027-02-01T10:00:00.000Z'
const input = (price_cents = 21900, over = {}) => ({ buyers_told: true, rules: [{ product_id: 'p1', price_cents }], ...over })
const build = (args) => buildRenewalConfig({ prior: null, enabled: true, input: input(), nowIso: T1, ...args })

describe('eurosToCents', () => {
  it.each([['219', 21900], [' 219.5 ', 21950], ['219,05', 21905], ['0.50', 50], ['10000', 1000000]])('%s', (t, c) => expect(eurosToCents(t)).toBe(c))
  it.each(['', '0.49', '10000.01', '-5', '1e3', '219.999', '€219', '2,190'])('refuses %s', (t) => expect(eurosToCents(t)).toBeNull())
})

describe('buildRenewalConfig', () => {
  it('stamps a new row with the server time and drops a since the browser sent', () => {
    const r = build({ input: input(21900, { rules: [{ product_id: 'p1', price_cents: 21900, since: '2000-01-01', prices: [{ price_cents: 1, since: '2000-01-01' }] }] }) })
    expect(r).toEqual({ config: { buyers_told: true, rules: [{ product_id: 'p1', prices: [{ price_cents: 21900, since: T1 }] }] } })
  })
  it('an edited price reaches new joiners only; an unchanged one keeps its start', () => {
    const prior = { enabled: true, config: build().config }
    expect(build({ prior, nowIso: T2 }).config).toEqual(prior.config)
    const [rule] = build({ prior, nowIso: T2, input: input(22900) }).config.rules
    expect(priceForJoiner(rule, '2027-01-15T00:00:00Z')).toBe(21900)
    expect(priceForJoiner(rule, '2027-02-02T00:00:00Z')).toBe(22900)
    expect(priceForJoiner(rule, '2026-12-31T00:00:00Z')).toBeNull()
  })
  it('switching it on starts the clock again, so nobody from before is covered', () => {
    const prior = { enabled: false, config: build().config }
    expect(build({ prior, nowIso: T2 }).config.rules[0].prices).toEqual([{ price_cents: 21900, since: T2 }])
  })
  it.each([
    ['no_rules', input(1, { rules: [] })], ['buyers_not_told', input(21900, { buyers_told: 'yes' })],
    ['bad_price', input(49)], ['bad_price', input(219.5)], ['bad_membership', input(1, { rules: [null] })],
    ['duplicate_membership', input(1, { rules: [{ product_id: 'p', price_cents: 100 }, { product_id: 'p', price_cents: 200 }] })],
  ])('refuses %s', (error, sent) => expect(build({ input: sent })).toEqual({ error }))
  it('saves switched off without the tick', () => {
    expect(build({ enabled: false, input: input(21900, { buyers_told: false }) }).config.buyers_told).toBe(false)
  })
  it('reads a broken stored config as nothing', () => {
    expect(readRenewalConfig({ buyers_told: 1, rules: [{ product_id: 'p', prices: [{ price_cents: 'x', since: T1 }] }, 3] })).toEqual({ buyersTold: false, rules: [] })
  })
})

describe('decideRenewalPrice', () => {
  const live = (over) => ({ status: 'active', priceCents: 9900, pendingCents: null, periodStart: T1, endsAtPeriodEnd: false, ...over })
  const row = (over) => ({ from_cents: 9900, to_cents: 21900, renews_at: T2, ...over })
  it.each([
    ['a first look sends', live(), row({ from_cents: null, renews_at: null }), 'send'],
    ['the same price again sends', live(), row(), 'send'],
    ['already there', live({ priceCents: 21900 }), row(), 'done'],
    ['already waiting to apply', live({ pendingCents: 21900 }), row(), 'done'],
    ['a price a person set', live({ priceCents: 18900 }), row(), 'skipped'],
    ['a change a person has open', live({ pendingCents: 18900 }), row({ from_cents: null }), 'skipped'],
    ['a change back to today\'s price a person has open', live({ priceCents: 21900, pendingCents: 9900 }), row(), 'skipped'],
    ['it renewed first', live({ periodStart: T2 }), row(), 'missed'],
    ['cancelled', live({ status: 'cancelled' }), row(), 'skipped'],
    ['set to end', live({ endsAtPeriodEnd: true }), row(), 'wait'],
    ['not paid yet', live({ status: 'incomplete' }), row(), 'wait'],
    ['no price', live({ priceCents: null }), row({ from_cents: null }), 'wait'],
  ])('%s', (_n, l, r, action) => expect(decideRenewalPrice({ live: l, row: r }).action).toBe(action))
})
