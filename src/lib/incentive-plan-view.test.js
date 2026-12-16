import { describe, it, expect } from 'vitest'
import { kpiValues } from './incentive-plan-view.js'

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
