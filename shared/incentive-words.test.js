// INCPLAN.3 — the plan's words, one module for the web pages and the phone screens. Unknown is never
// zero, and nothing names a payout month.
import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  NOT_TRACKED, AWAITING, NOT_KNOWN, WORKED_OUT, euro, PERCENT_KPIS, isPercentKpi, formatKpiValue,
  kpiLabel, ENTERED_KPIS, isEnteredKpi, kpiStatusWords, bonusWords, monthLabel, dayLabel, quarterLabel,
  paidTierWords, payDueMonthNote, planStateLabel, profitCheckWords, quarterTotalWords, nextTierWords, kpiWaitsOnPerson,
} from './incentive-words.js'

afterEach(() => { vi.restoreAllMocks() })

describe('euro on an engine whose Intl cannot format', () => {
  it('importing does not build a formatter, and a throwing Intl falls back to a plain euro sign', async () => {
    const spy = vi.spyOn(Intl, 'NumberFormat').mockImplementation(() => { throw new RangeError('no currency') })
    vi.resetModules()
    const fresh = await import('./incentive-words.js')
    expect(spy).not.toHaveBeenCalled()
    expect(fresh.euro(1200)).toBe('€1200')
    expect(fresh.euro(null)).toBeNull()
  })
})

describe('unknown is never zero', () => {
  it('euro gives null for anything that is not a number, and the amount for a known zero', () => {
    expect(euro(null)).toBeNull()
    expect(euro(undefined)).toBeNull()
    expect(euro(Number.NaN)).toBeNull()
    expect(euro(0)).toBe('€0.00')
    expect(euro(1200)).toBe('€1,200.00')
  })
  it('has words of its own', () => {
    expect(NOT_KNOWN).toBe('Not known yet')
    expect(NOT_TRACKED).toBe('Not tracked yet')
    expect(AWAITING).toBe('Awaiting sign-off')
    expect(WORKED_OUT).toBe("Worked out once the year's quarters are signed off.")
    expect(WORKED_OUT).not.toMatch(/paid|payout/i)
  })
})

describe('KPI figures', () => {
  it('keeps events and cleanliness among the percentages', () => {
    expect(PERCENT_KPIS).toEqual(new Set(['churn', 'trial_conversion', 'attendance', 'arrears', 'cost_control', 'events', 'cleanliness']))
    expect(isPercentKpi('events')).toBe(true)
    expect(isPercentKpi('coaching')).toBe(false)
  })
  it('formats a figure, and null when there is none', () => {
    expect(formatKpiValue('churn', 2.345)).toBe('2.3%')
    expect(formatKpiValue('coaching', 4)).toBe('4')
    expect(formatKpiValue('churn', null)).toBeNull()
    expect(formatKpiValue('churn', true)).toBeNull()
  })
  it('labels a KPI, and falls back to its key', () => {
    expect(kpiLabel('trial_conversion')).toBe('Trial conversion')
    expect(kpiLabel('something_new')).toBe('something_new')
  })
  it('knows which KPIs a person enters', () => {
    expect(ENTERED_KPIS).toEqual(new Set(['coaching', 'communication', 'cleanliness', 'cost_control', 'events']))
    expect(isEnteredKpi('churn')).toBe(false)
  })
})

describe('kpiStatusWords', () => {
  it('says each level in words, with a tone (never colour alone)', () => {
    expect(kpiStatusWords('target')).toEqual({ words: 'On target', tone: 'good' })
    expect(kpiStatusWords('stretch')).toEqual({ words: 'On target', tone: 'good' })
    expect(kpiStatusWords('threshold')).toEqual({ words: 'Earning half', tone: 'half' })
    expect(kpiStatusWords('none')).toEqual({ words: 'Below threshold', tone: 'below' })
  })
  it('an entered KPI with no level waits on a person; a measured one was not read', () => {
    expect(kpiStatusWords(null, { entered: true })).toEqual({ words: AWAITING, tone: 'waiting' })
    expect(kpiStatusWords(null, { passFail: true }).words).toBe(AWAITING)
    expect(kpiStatusWords(null)).toEqual({ words: NOT_TRACKED, tone: 'unknown' })
  })
})

describe('bonusWords', () => {
  it('none closed yet: starts after the first quarter', () => {
    expect(bonusWords({ amount: null, quarters: 0, of: 4 })).toEqual({ value: 'Starts after the first quarter', note: WORKED_OUT })
  })
  it('names the quarters the plan covers', () => {
    expect(bonusWords({ amount: 300, quarters: 2, of: 3 })).toEqual({ value: '€300.00', note: `So far, after 2 of 3 quarters. ${WORKED_OUT}` })
  })
  it('not read is not known; a closed quarter with no total awaits sign-off; never €0', () => {
    expect(bonusWords({ amount: null, quarters: 1 }, { unreadable: true }).value).toBe(NOT_KNOWN)
    expect(bonusWords({ amount: null, quarters: 1 }).value).toBe(AWAITING)
    expect(bonusWords(null).value).toBe(AWAITING)
  })
})

describe('periods in words', () => {
  it('names months, days and quarters', () => {
    expect(monthLabel('2027-01')).toBe('January 2027')
    expect(monthLabel('2027-03-01')).toBe('March 2027')
    expect(dayLabel('2027-01-31')).toBe('31 January 2027')
    expect(quarterLabel('2027-Q2')).toBe('Q2 2027')
  })
})

describe('nextTierWords', () => {
  it('not known, top tier, a rise, or nothing more', () => {
    expect(nextTierWords({ tier: 2, rise: 100 }, null)).toBe(NOT_KNOWN)
    expect(nextTierWords(null, 3)).toBe('Top tier')
    expect(nextTierWords({ tier: 2, rise: 100 }, 1)).toBe('+€100.00 a month at Tier 2')
    expect(nextTierWords({ tier: 2, rise: 0 }, 1)).toBe('Tier 2 adds nothing: the locked part already covers it')
  })
})

describe('kpiWaitsOnPerson', () => {
  it('an entered KPI, or one the terms score pass or fail', () => {
    expect(kpiWaitsOnPerson({ key: 'coaching' })).toBe(true)
    expect(kpiWaitsOnPerson({ key: 'churn', direction: 'pass_fail' })).toBe(true)
    expect(kpiWaitsOnPerson({ key: 'churn', direction: 'lower_better' })).toBe(false)
    expect(kpiWaitsOnPerson(null)).toBe(false)
  })
})

describe('plan words', () => {
  it('the tier being paid: Base, Tier n, or null when not known', () => {
    expect(paidTierWords(0)).toBe('Base')
    expect(paidTierWords(2)).toBe('Tier 2')
    expect(paidTierWords(null)).toBeNull()
    expect(paidTierWords(undefined)).toBeNull()
  })
  it('the plan state: ends on a day, ended, or nothing', () => {
    expect(planStateLabel({ state: 'ending', ends_on: '2027-06-30' })).toBe('Ends on 30 June 2027')
    expect(planStateLabel({ state: 'ending', ends_on: null })).toBeNull()
    expect(planStateLabel({ state: 'ended' })).toBe('Ended')
    expect(planStateLabel({ state: 'active' })).toBeNull()
  })
  it('the profit check by its state only', () => {
    expect(profitCheckWords(true)).toBe('Passed')
    expect(profitCheckWords(false)).toBe('Missed')
    expect(profitCheckWords(null)).toBe('Not entered yet')
  })
  it('a quarter total: the amount, a missed gate, or awaiting sign-off', () => {
    expect(quarterTotalWords({ quarter_total: 500, profit_gate: { passed: true } })).toBe('€500.00')
    expect(quarterTotalWords({ quarter_total: 0, profit_gate: { passed: false } })).toBe('Profit gate missed')
    expect(quarterTotalWords({ quarter_total: null })).toBe(AWAITING)
  })
})

describe('payDueMonthNote', () => {
  it('says the month\'s state and the tier it is paid at, never the tier reached', () => {
    expect(payDueMonthNote({ status: 'locked', tier: 2, paid_tier: 1 })).toBe('Locked · Tier paid: Tier 1')
    expect(payDueMonthNote({ status: 'provisional', tier: 1, paid_tier: 0 })).toBe('Provisional · Tier paid: Base')
    expect(payDueMonthNote({ status: 'provisional', tier: 2, paid_tier: null })).toBe('Provisional · Tier paid: Not known yet')
  })
})
