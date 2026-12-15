import { describe, it, expect } from 'vitest'
import {
  LEVEL_PAYOUT, kpiLevel, kpiEarned, quarterScore, yearBonus, tierReached, tierHistory,
} from './incentive-scoring'

const A = '00000000-0000-0000-0000-00000000000a'
const B = '00000000-0000-0000-0000-00000000000b'

const lower = { key: 'churn', weight: 0.2, scope: 'per_studio_half', direction: 'lower_better', threshold: 10, target: 8, stretch: 6 }
const higher = { key: 'attendance', weight: 0.2, scope: 'per_studio_half', direction: 'higher_better', threshold: 50, target: 60, stretch: 70 }
const passFail = { key: 'cleanliness', weight: 0.1, scope: 'per_studio_half', direction: 'pass_fail' }
const noStretch = { key: 'arrears', weight: 0.1, scope: 'combined', direction: 'higher_better', threshold: 5, target: 10 }

const terms = {
  base: 30000,
  tiers: [
    { tier: 1, supplement: 2000, thresholds: { [A]: 100, [B]: 50 } },
    { tier: 2, supplement: 4000, thresholds: { [A]: 150, [B]: 80 } },
    { tier: 3, supplement: 6000, thresholds: { [A]: 200, [B]: 120 } },
  ],
  kpi_max: 1000,
  kpis: [lower, higher, passFail, noStretch],
}

describe('kpiLevel', () => {
  it('lower-better edges', () => {
    expect(kpiLevel(lower, 6)).toBe('stretch')
    expect(kpiLevel(lower, 8)).toBe('target')
    expect(kpiLevel(lower, 10)).toBe('threshold')
    expect(kpiLevel(lower, 10.01)).toBe('none')
    expect(kpiLevel(lower, 7)).toBe('target')
  })
  it('higher-better edges', () => {
    expect(kpiLevel(higher, 70)).toBe('stretch')
    expect(kpiLevel(higher, 60)).toBe('target')
    expect(kpiLevel(higher, 50)).toBe('threshold')
    expect(kpiLevel(higher, 49.99)).toBe('none')
  })
  it('pass/fail', () => {
    expect(kpiLevel(passFail, true)).toBe('target')
    expect(kpiLevel(passFail, false)).toBe('none')
    expect(kpiLevel(passFail, null)).toBe(null)
  })
  it('no stretch defined never reaches stretch', () => {
    expect(kpiLevel(noStretch, 1000)).toBe('target')
  })
  it('null value is null', () => {
    expect(kpiLevel(lower, null)).toBe(null)
    expect(kpiLevel(lower, undefined)).toBe(null)
  })
  it('payouts', () => {
    expect(LEVEL_PAYOUT).toEqual({ none: 0, threshold: 0.5, target: 1, stretch: 1.2 })
  })
})

describe('kpiEarned', () => {
  it('per_studio_half pays half the share per studio', () => {
    // share 200: A target pays 100, B threshold pays 50
    expect(kpiEarned(higher, { [A]: 60, [B]: 50 }, 1000).earned).toBe(150)
  })
  it('a studio with no figure makes earned null, never 0', () => {
    expect(kpiEarned(higher, { [A]: 60, [B]: null }, 1000).earned).toBe(null)
  })
  it('combined takes one value', () => {
    expect(kpiEarned(noStretch, 10, 1000).earned).toBe(100)
    expect(kpiEarned(noStretch, null, 1000).earned).toBe(null)
    expect(kpiEarned(noStretch, 3, 1000).earned).toBe(0)
  })
  it('stretch pays 120%', () => {
    expect(kpiEarned(higher, { [A]: 70, [B]: 70 }, 1000).earned).toBe(240)
  })
  it('a single covered studio takes the whole share', () => {
    expect(kpiEarned(higher, { [A]: 60 }, 1000).earned).toBe(200)
  })
})

describe('quarterScore', () => {
  const values = {
    churn: { [A]: 8, [B]: 8 },
    attendance: { [A]: 60, [B]: 60 },
    cleanliness: { [A]: true, [B]: true },
    arrears: 10,
  }
  it('sums the shares', () => {
    const r = quarterScore(terms, values, { profitGatePassed: true })
    expect(r.total).toBe(200 + 200 + 100 + 100)
    expect(r.byKpi.churn.earned).toBe(200)
  })
  it('gate false is zero, gate null is null', () => {
    expect(quarterScore(terms, values, { profitGatePassed: false }).total).toBe(0)
    expect(quarterScore(terms, values, { profitGatePassed: null }).total).toBe(null)
  })
  it('a KPI that could not be read leaves the total null', () => {
    const r = quarterScore(terms, { ...values, arrears: null }, { profitGatePassed: true })
    expect(r.total).toBe(null)
    expect(r.byKpi.arrears.earned).toBe(null)
  })
})

describe('yearBonus', () => {
  it('is the mean, capped at kpi_max', () => {
    expect(yearBonus({ kpi_max: 1200 }, [1000, 1000, 1000, 2000])).toBe(1200)
    expect(yearBonus({ kpi_max: 1200 }, [400, 800, 1000, 600])).toBe(700)
  })
  it('null unless there are exactly four quarters', () => {
    expect(yearBonus({ kpi_max: 1200 }, [1000, 1000, 1000])).toBe(null)
    expect(yearBonus({ kpi_max: 1200 }, [1000, 1000, 1000, 1000, 1000])).toBe(null)
  })
  it('null if any quarter is null', () => {
    expect(yearBonus({ kpi_max: 1200 }, [1000, null, 1000, 1000])).toBe(null)
  })
})

describe('tierHistory slides and gaps', () => {
  const t3 = { ...terms, tiers: [...terms.tiers] }
  it('tier 2 to 0 takes four low month ends', () => {
    const h = tierHistory(t3, [
      m('2027-01', 2), m('2027-02', 0), m('2027-03', 0), m('2027-04', 0), m('2027-05', 0), m('2027-06', 0),
    ])
    expect(paidOf(h)).toEqual([0, 2, 2, 1, 1, 0])
  })
  it('a gap in the month list is not a month: it adds no low month and no known month', () => {
    // March is missing: January and February low would drop at March; April below counts as the
    // third, so only one more low month end drops nothing yet.
    const h = tierHistory(t3, [m('2027-01', 1), m('2027-02', 0), m('2027-04', 0), m('2027-05', 0)])
    expect(paidOf(h)).toEqual([0, 1, 1, 0])
  })
})

describe('tierReached', () => {
  it('highest tier every studio meets', () => {
    expect(tierReached(terms, { [A]: 160, [B]: 90 })).toBe(2)
    expect(tierReached(terms, { [A]: 250, [B]: 60 })).toBe(1)
  })
  it('one studio short of tier 1 is 0', () => {
    expect(tierReached(terms, { [A]: 500, [B]: 49 })).toBe(0)
  })
  it('a null count is null', () => {
    expect(tierReached(terms, { [A]: 500, [B]: null })).toBe(null)
  })
})

const m = (month, reached) => ({ month, reached })
const paidOf = (h) => h.map((x) => x.paidTier)

describe('tierHistory', () => {
  it('reached tier sets next month', () => {
    const h = tierHistory(terms, [m('2027-01', 1), m('2027-02', 1)])
    expect(paidOf(h)).toEqual([0, 1])
  })
  it('one month below keeps the paid tier; two drop one tier', () => {
    const h = tierHistory(terms, [
      m('2027-01', 1), m('2027-02', 0), m('2027-03', 0), m('2027-04', 0),
    ])
    expect(paidOf(h)).toEqual([0, 1, 1, 0])
  })
  it('a recovery resets the streak', () => {
    const h = tierHistory(terms, [
      m('2027-01', 1), m('2027-02', 0), m('2027-03', 1), m('2027-04', 0), m('2027-05', 1),
    ])
    expect(paidOf(h)).toEqual([0, 1, 1, 1, 1])
  })
  it('an unknown month keeps the tier and does not count towards a drop', () => {
    // Feb below (1), Mar unknown (no change), Apr recovers: never two in a row
    const h = tierHistory(terms, [
      m('2027-01', 1), m('2027-02', 0), m('2027-03', null), m('2027-04', 1), m('2027-05', 0),
    ])
    expect(paidOf(h)).toEqual([0, 1, 1, 1, 1])
    // Feb below (1), Mar unknown, Apr below (2): drops for May
    const h2 = tierHistory(terms, [
      m('2027-01', 1), m('2027-02', 0), m('2027-03', null), m('2027-04', 0), m('2027-05', 0),
    ])
    expect(paidOf(h2)).toEqual([0, 1, 1, 1, 0])
  })
  const half = (t) => terms.tiers.find((x) => x.tier === t).supplement / 2
  it('tier held through two calendar quarters locks half its supplement', () => {
    const months = ['01', '02', '03', '04', '05', '06', '07'].map((n) => m(`2027-${n}`, 1))
    const h = tierHistory(terms, months)
    expect(h[5].lockedSupplement).toBe(0) // June
    expect(h[6].lockedSupplement).toBe(half(1)) // July
  })
  it('a later higher lock replaces, never adds, and survives a drop', () => {
    const months = []
    for (let i = 1; i <= 12; i++) months.push(m(`2027-${String(i).padStart(2, '0')}`, 1))
    for (let i = 1; i <= 7; i++) months.push(m(`2028-${String(i).padStart(2, '0')}`, 2))
    for (let i = 8; i <= 12; i++) months.push(m(`2028-${String(i).padStart(2, '0')}`, 0))
    const h = tierHistory(terms, months)
    const at = (mm) => h.find((x) => x.month === mm).lockedSupplement
    expect(at('2027-12')).toBe(half(1))
    // tier 2 reached from 2028-01: Q1 and Q2 of 2028 both hold it, lock from July
    expect(at('2028-06')).toBe(half(1))
    expect(at('2028-07')).toBe(half(2))
    expect(at('2028-12')).toBe(half(2))
    expect(h[h.length - 1].paidTier).toBe(0)
  })
  it('tier 2 held for two quarters locks half of tier 2, not the sum', () => {
    const months = []
    for (let i = 1; i <= 12; i++) months.push(m(`2027-${String(i).padStart(2, '0')}`, 2))
    for (let i = 1; i <= 3; i++) months.push(m(`2028-${String(i).padStart(2, '0')}`, 0))
    const h = tierHistory(terms, months)
    const at = (mm) => h.find((x) => x.month === mm).lockedSupplement
    expect(at('2027-07')).toBe(half(2)) // tier 1 and tier 2 both locked; larger wins
    expect(at('2027-07')).not.toBe(half(1) + half(2))
    expect(at('2028-03')).toBe(half(2)) // stays after drops
  })
  it('an unknown month in a quarter blocks the lock', () => {
    const months = ['01', '02', '03', '04', '05', '06', '07'].map((n) => m(`2027-${n}`, 1))
    months[1] = m('2027-02', null)
    const h = tierHistory(terms, months)
    expect(h[6].lockedSupplement).toBe(0)
  })
  it('accepts first-of-month dates', () => {
    const h = tierHistory(terms, [m('2027-01-01', 1), m('2027-02-01', 1)])
    expect(paidOf(h)).toEqual([0, 1])
  })
})
