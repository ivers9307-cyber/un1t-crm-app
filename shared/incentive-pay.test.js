import { describe, it, expect } from 'vitest'
import { baseFor, provisionalPay, milestoneDueMonth, monthPayDue, yearBonusDue } from './incentive-pay'

const terms = {
  base: 3000,
  base_rise: { amount: 200 },
  kpi_max: 1000,
  tiers: [{ tier: 1, supplement: 500 }, { tier: 2, supplement: 800 }],
  debt: { milestones: 3, per_milestone: 250 },
}

describe('milestoneDueMonth', () => {
  it('is the month after, across a year end too', () => {
    expect(milestoneDueMonth('2026-05-31')).toBe('2026-06-01')
    expect(milestoneDueMonth('2026-12-02')).toBe('2027-01-01')
  })
})

describe('milestoneDueMonth input', () => {
  it('is null for anything that is not a date', () => {
    expect(milestoneDueMonth('garbage')).toBeNull()
    expect(milestoneDueMonth(undefined)).toBeNull()
  })
})

describe('monthPayDue', () => {
  it('puts a mid-month rise in next month, not that month', () => {
    const baseRise = { delivered_on: '2026-03-15' }
    const march = monthPayDue(terms, { month: '2026-03-01', paidTier: 1, lockedSupplement: 0, baseRise, milestonesConfirmed: [] })
    const april = monthPayDue(terms, { month: '2026-04-01', paidTier: 1, lockedSupplement: 0, baseRise, milestonesConfirmed: [] })
    expect(march.lines[0]).toMatchObject({ kind: 'base', label: 'Base', amount: 3000 })
    expect(april.lines[0].amount).toBe(3200)
    expect(april.lines[1]).toMatchObject({ kind: 'tier', label: 'Tier 1 supplement', amount: 500 })
    expect(april.total).toBe(3700)
  })

  it('keeps a locked part inside the tier pay, never on top', () => {
    const r = monthPayDue(terms, { month: '2026-04-01', paidTier: 1, lockedSupplement: 800, baseRise: null, milestonesConfirmed: [] })
    expect(r.lines[1].amount).toBe(800)
    expect(r.total).toBe(3800)
  })

  it('pays a milestone confirmed on 31 May in June, and two in a month as two lines', () => {
    const ms = [{ n: 1, confirmed_on: '2026-05-10' }, { n: 2, confirmed_on: '2026-05-31' }]
    const may = monthPayDue(terms, { month: '2026-05-01', paidTier: 0, lockedSupplement: 0, baseRise: null, milestonesConfirmed: ms })
    const june = monthPayDue(terms, { month: '2026-06-01', paidTier: 0, lockedSupplement: 0, baseRise: null, milestonesConfirmed: ms })
    expect(may.lines.filter((l) => l.kind === 'milestone')).toHaveLength(0)
    const lines = june.lines.filter((l) => l.kind === 'milestone')
    expect(lines.map((l) => [l.label, l.amount])).toEqual([['Debt milestone 1', 250], ['Debt milestone 2', 250]])
    expect(june.total).toBe(3500)
  })

  it('pays a milestone number once even when it is entered twice', () => {
    const ms = [{ n: 2, confirmed_on: '2026-05-20' }, { n: 2, confirmed_on: '2026-05-04' }]
    const june = monthPayDue(terms, { month: '2026-06-01', paidTier: 0, lockedSupplement: 0, baseRise: null, milestonesConfirmed: ms })
    expect(june.lines.filter((l) => l.kind === 'milestone')).toHaveLength(1)
    expect(june.total).toBe(3250)
  })

  it('does not pay a milestone confirmed two months earlier, and skips unreadable dates', () => {
    const ms = [{ n: 1, confirmed_on: '2026-04-10' }, { n: 2, confirmed_on: 'garbage' }, { n: 3 }]
    const june = monthPayDue(terms, { month: '2026-06-01', paidTier: 0, lockedSupplement: 0, baseRise: null, milestonesConfirmed: ms })
    expect(june.lines.some((l) => l.kind === 'milestone')).toBe(false)
    expect(june.total).toBe(3000)
  })

  it('an unreadable per-milestone amount leaves the line and total null', () => {
    const bad = { ...terms, debt: { milestones: 3, per_milestone: null } }
    const june = monthPayDue(bad, { month: '2026-06-01', paidTier: 0, lockedSupplement: 0, baseRise: null, milestonesConfirmed: [{ n: 1, confirmed_on: '2026-05-10' }] })
    expect(june.lines.find((l) => l.kind === 'milestone').amount).toBeNull()
    expect(june.total).toBeNull()
  })

  it('gives no milestone lines to a plan without debt terms', () => {
    const { debt: _debt, ...noDebt } = terms
    const r = monthPayDue(noDebt, { month: '2026-06-01', paidTier: 0, lockedSupplement: 0, baseRise: null, milestonesConfirmed: [{ n: 1, confirmed_on: '2026-05-10' }] })
    expect(r.lines.some((l) => l.kind === 'milestone')).toBe(false)
  })

  it('an unknown paid tier gives a null tier line and a null total, never the base alone', () => {
    const r = monthPayDue(terms, { month: '2026-06-01', paidTier: null, lockedSupplement: 0, baseRise: null, milestonesConfirmed: [] })
    expect(r.lines.find((l) => l.kind === 'tier').amount).toBeNull()
    expect(r.total).toBeNull()
  })
})

describe('yearBonusDue', () => {
  it('is null with three locked quarters, or when not all locked', () => {
    expect(yearBonusDue(terms, [500, 600, 700], { allLocked: true, of: 4 })).toBeNull()
    expect(yearBonusDue(terms, [500, 600, 700, 800], { allLocked: false, of: 4 })).toBeNull()
    expect(yearBonusDue(terms, [500, 600, 700, null], { allLocked: true, of: 4 })).toBeNull()
  })
  it('is the mean, capped at the plan maximum, with four', () => {
    expect(yearBonusDue(terms, [400, 600, 800, 1000], { allLocked: true, of: 4 })).toBe(700)
    expect(yearBonusDue(terms, [2000, 2000, 2000, 2000], { allLocked: true, of: 4 })).toBe(1000)
    expect(yearBonusDue(terms, [300, 600, 900], { allLocked: true, of: 3 })).toBe(600)
    expect(() => yearBonusDue(terms, [300, 600, 900], { allLocked: true })).toThrow(TypeError)
  })
})

describe('re-used pieces', () => {
  it('baseFor and provisionalPay behave as before', () => {
    expect(baseFor(terms, '2026-04-01', null)).toBe(3000)
    expect(provisionalPay(terms, 2, 0, { base: 3000 })).toEqual({ base: 3000, supplement: 800, total: 3800 })
  })
})
