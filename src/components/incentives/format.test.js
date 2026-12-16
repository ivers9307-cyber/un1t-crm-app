// INCPLAN.1 — every KPI measured as a share of something is shown with a % sign.
import { describe, it, expect } from 'vitest'
import { formatKpiValue } from './format'

describe('formatKpiValue', () => {
  it.each(['churn', 'trial_conversion', 'attendance', 'arrears', 'cost_control', 'events', 'cleanliness'])('shows %s as a percentage', (key) => {
    expect(formatKpiValue(key, 25)).toBe('25%')
  })

  it('shows a measured zero event margin as 0%, and unknown as null', () => {
    expect(formatKpiValue('events', 0)).toBe('0%')
    expect(formatKpiValue('events', null)).toBeNull()
  })
})
