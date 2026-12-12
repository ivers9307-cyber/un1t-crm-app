// RETAIN.2 — intervalMonths, and its twin in shared/studio-kpi-math.js.
import { describe, it, expect } from 'vitest'
import { intervalMonths as sharedIntervalMonths } from '@shared/studio-kpi-math'
import { intervalMonths } from './billing-interval'

const UNREADABLE = [null, undefined, '', 'monthly', '0 months', 5]

describe('intervalMonths', () => {
  it('reads months, years, weeks and days', () => {
    expect(intervalMonths('3 months')).toBe(3)
    expect(intervalMonths('1 month')).toBe(1)
    expect(intervalMonths('1 year')).toBe(12)
    expect(intervalMonths('2 years')).toBe(24)
    expect(intervalMonths('2 weeks')).toBe(2 * (12 / 52))
    expect(intervalMonths('1 week')).toBe(12 / 52)
    expect(intervalMonths('30 days')).toBe(30 * (1 / 30))
    expect(intervalMonths('1 day')).toBe(1 / 30)
  })

  it('takes case and spacing as the pattern allows', () => {
    expect(intervalMonths('6 MONTHS')).toBe(6)
    expect(intervalMonths('6months')).toBe(6)
    expect(intervalMonths('every 2   Years')).toBe(24)
  })

  it('answers null for an interval it cannot read', () => {
    for (const v of UNREADABLE) expect(intervalMonths(v), String(v)).toBeNull()
  })
})

describe('intervalMonths against the shared copy', () => {
  const READABLE = ['1 month', '3 months', '6 months', '12 months', '1 year', '2 years', '1 week', '2 weeks', '4 weeks', '1 day', '14 days', '30 days', '6 MONTHS', '6months']

  it('gives the same answer on every readable interval', () => {
    for (const v of READABLE) expect(intervalMonths(v), v).toBe(sharedIntervalMonths(v))
  })

  it('differs on one thing only: unreadable is null here and monthly there', () => {
    for (const v of UNREADABLE) {
      expect(intervalMonths(v), String(v)).toBeNull()
      expect(sharedIntervalMonths(v), String(v)).toBe(1)
    }
  })
})
