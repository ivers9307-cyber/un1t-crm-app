// INCPLAN.1 — every KPI measured as a share of something is shown with a % sign.
import { describe, it, expect } from 'vitest'
import { formatKpiValue, kpiStatus, ENTERED_KPIS, quarterLabel, quarterMonths, monthLabel, inputKey } from './format'

describe('formatKpiValue', () => {
  it.each(['churn', 'trial_conversion', 'attendance', 'arrears', 'cost_control', 'events', 'cleanliness'])('shows %s as a percentage', (key) => {
    expect(formatKpiValue(key, 25)).toBe('25%')
  })

  it('shows a measured zero event margin as 0%, and unknown as null', () => {
    expect(formatKpiValue('events', 0)).toBe('0%')
    expect(formatKpiValue('events', null)).toBeNull()
  })
})

// INCPLAN.2 — a KPI typed in by a person waits on them; a measured one that is null was not read.
describe('kpiStatus', () => {
  it('is "Awaiting sign-off" for a null entered KPI and "Not tracked yet" for a null measured one', () => {
    expect(ENTERED_KPIS).toEqual(new Set(['coaching', 'communication', 'cleanliness', 'cost_control', 'events']))
    expect(kpiStatus(null, { entered: true }).words).toBe('Awaiting sign-off')
    expect(kpiStatus(null, { entered: false }).words).toBe('Not tracked yet')
    expect(kpiStatus(null).words).toBe('Not tracked yet')
  })
  it('says the level in words whatever the kind', () => {
    expect(kpiStatus('target', { entered: true }).words).toBe('On target')
    expect(kpiStatus('none', { entered: false }).words).toBe('Below threshold')
  })
})

describe('periods in words', () => {
  it('names quarters and months', () => {
    expect(quarterLabel('2027-Q1')).toBe('Q1 2027')
    expect(quarterMonths('2027-Q2')).toEqual(['2027-04', '2027-05', '2027-06'])
    expect(monthLabel('2027-01')).toBe('January 2027')
    expect(inputKey('cleanliness', null, '2027-01')).toBe('cleanliness||2027-01')
  })
})
