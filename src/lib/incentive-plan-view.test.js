import { describe, it, expect } from 'vitest'
import { kpiValues, buildHistory, baseFor, provisionalPay, nextTierRise } from './incentive-plan-view.js'

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const kpi = { key: 'churn', scope: 'combined', direction: 'lower_better', weight: 1 }
const studio = (churn) => ({ churnPct: 1, counts: { churn } })

describe('kpiValues pooled monthly mean', () => {
  it('pools each month across studios, then takes the mean of the monthly rates', () => {
    // Month 1: (1+10)/(100+100) = 5.5%. Month 2: (50+1)/(100+100) = 25.5%. Mean 15.5.
    // Pooled over everything it would be 62/400 = 15.5 too, so make the sizes differ:
    const byLocation = {
      [A]: studio([{ num: 1, den: 100 }, { num: 5, den: 10 }]),
      [B]: studio([{ num: 0, den: 100 }, { num: 0, den: 10 }]),
    }
    // Month 1: 1/200 = 0.5%. Month 2: 5/20 = 25%. Mean 12.75. All pooled would be 6/220 = 2.73.
    expect(kpiValues(kpi, byLocation, [A, B])).toBe(12.75)
  })
  it('is null when any month is unknown at any studio', () => {
    const byLocation = { [A]: studio([{ num: 1, den: 100 }]), [B]: studio(null) }
    expect(kpiValues(kpi, byLocation, [A, B])).toBeNull()
  })
  it('is null when a month pools to no denominator', () => {
    const byLocation = { [A]: studio([{ num: 0, den: 0 }]), [B]: studio([{ num: 0, den: 0 }]) }
    expect(kpiValues(kpi, byLocation, [A, B])).toBeNull()
  })
})

const TERMS = {
  base: 1000,
  tiers: [
    { tier: 1, supplement: 100, thresholds: { [A]: 10 } },
    { tier: 2, supplement: 250, thresholds: { [A]: 20 } },
  ],
}

describe('buildHistory by each month\'s own terms', () => {
  it('a version effective from month 3 reaches months 3 on only', async () => {
    const raised = { ...TERMS, tiers: [{ ...TERMS.tiers[0], supplement: 400 }, TERMS.tiers[1]] }
    const termsAt = (day) => (day >= '2027-03-01' ? raised : TERMS)
    // Lock from months 1-6 at tier 1; the supplement in force in June (raised) halves.
    const out = await buildHistory(termsAt, { starts_on: '2027-01-01' }, [], '2027-07-01', 1, async () => 1)
    expect(out.lockedSupplement).toBe(200)
    // Month 2 (end-of-month day Feb) sees the old terms, month 3 the new: probe through termsAt.
    expect(termsAt('2027-02-28').tiers[0].supplement).toBe(100)
    expect(termsAt('2027-03-31').tiers[0].supplement).toBe(400)
  })
  it('passes each month its own supplements into tierHistory', async () => {
    const seen = []
    const termsAt = (day) => { seen.push(day); return TERMS }
    await buildHistory(termsAt, { starts_on: '2027-01-01' }, [], '2027-03-01', 1, async () => 1)
    expect(seen).toContain('2027-01-31')
    expect(seen).toContain('2027-02-28')
    expect(seen).toContain('2027-03-31')
  })
})

describe('baseFor', () => {
  const t = { ...TERMS, base_rise: { amount: 200, condition: 'x' } }
  it('raises the base from the month after the delivery day', () => {
    const rise = { delivered_on: '2027-03-15' }
    expect(baseFor(t, '2027-03-01', rise)).toBe(1000)
    expect(baseFor(t, '2027-04-01', rise)).toBe(1200)
  })
  it('is the plain base with no delivery', () => {
    expect(baseFor(t, '2027-04-01', null)).toBe(1000)
  })
})

describe('provisionalPay base option', () => {
  it('uses the given base plus the higher of supplement and lock', () => {
    expect(provisionalPay(TERMS, 1, 150, { base: 1200 })).toEqual({ base: 1200, supplement: 150, total: 1350 })
  })
})

describe('nextTierRise', () => {
  it('is the next tier\'s supplement over the current', () => {
    expect(nextTierRise(TERMS, 1, 0)).toEqual({ tier: 2, rise: 150 })
  })
  it('is zero when the locked part equals the next supplement', () => {
    expect(nextTierRise(TERMS, 1, 250)).toEqual({ tier: 2, rise: 0 })
  })
  it('is null at the top tier and for an unknown tier', () => {
    expect(nextTierRise(TERMS, 2, 0)).toBeNull()
    expect(nextTierRise(TERMS, null, 0)).toBeNull()
  })
})
