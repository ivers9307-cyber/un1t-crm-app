import { describe, it, expect } from 'vitest'
import { incentivePlanTermsSchema, incentivePlanCreateSchema } from '@/lib/schemas'

const A = '00000000-0000-0000-0000-00000000000a'
const B = '00000000-0000-0000-0000-00000000000b'
const C = '00000000-0000-0000-0000-00000000000c'
const terms = {
  tiers: [
    { tier: 1, supplement: 2000, thresholds: { [A]: 100, [B]: 50 } },
    { tier: 2, supplement: 4000, thresholds: { [A]: 150, [B]: 80 } },
    { tier: 3, supplement: 6000, thresholds: { [A]: 200, [B]: 120 } },
  ],
}

describe('incentivePlanTermsSchema', () => {
  const good = {
    base: 30000,
    tiers: terms.tiers,
    kpi_max: 1000,
    kpis: [
      { key: 'churn', weight: 0.5, scope: 'per_studio_half', direction: 'lower_better', threshold: 10, target: 8, stretch: 6 },
      { key: 'attendance', weight: 0.5, scope: 'combined', direction: 'higher_better', threshold: 50, target: 60 },
    ],
  }
  it('accepts a valid plan', () => {
    expect(incentivePlanTermsSchema.safeParse(good).success).toBe(true)
  })
  it('rejects weights that do not sum to 1', () => {
    const bad = { ...good, kpis: [{ ...good.kpis[0], weight: 0.5 }, { ...good.kpis[1], weight: 0.4 }] }
    expect(incentivePlanTermsSchema.safeParse(bad).success).toBe(false)
  })
  it('allows a weight sum within 0.001', () => {
    const ok = { ...good, kpis: [{ ...good.kpis[0], weight: 0.3333 }, { ...good.kpis[1], weight: 0.6666 }] }
    expect(incentivePlanTermsSchema.safeParse(ok).success).toBe(true)
  })
  it('rejects a tier missing a covered studio threshold', () => {
    const bad = { ...good, tiers: [good.tiers[0], { ...good.tiers[1], thresholds: { [A]: 150 } }, good.tiers[2]] }
    expect(incentivePlanTermsSchema.safeParse(bad).success).toBe(false)
  })
  it('rejects a lower-better KPI with target above threshold', () => {
    const bad = { ...good, kpis: [{ ...good.kpis[0], target: 12 }, good.kpis[1]] }
    expect(incentivePlanTermsSchema.safeParse(bad).success).toBe(false)
  })
  it('allows a weight sum of exactly 0.001 off', () => {
    const edge = { ...good, kpis: [{ ...good.kpis[0], weight: 0.5 }, { ...good.kpis[1], weight: 0.501 }] }
    expect(incentivePlanTermsSchema.safeParse(edge).success).toBe(true)
    const over = { ...good, kpis: [{ ...good.kpis[0], weight: 0.5 }, { ...good.kpis[1], weight: 0.5011 }] }
    expect(incentivePlanTermsSchema.safeParse(over).success).toBe(false)
  })
  it('rejects a duplicate KPI key', () => {
    const bad = { ...good, kpis: [good.kpis[0], { ...good.kpis[1], key: 'churn' }] }
    expect(incentivePlanTermsSchema.safeParse(bad).success).toBe(false)
  })
})

describe('incentivePlanCreateSchema', () => {
  it('needs a person, studios, a start and terms', () => {
    const r = incentivePlanCreateSchema.safeParse({
      profile_id: A, location_ids: [A, B], role_label: 'Manager', starts_on: '2027-01-01',
      terms: { base: 1, tiers: [], kpi_max: 1, kpis: [] },
    })
    expect(r.success).toBe(false)
  })
})

describe('incentivePlanCreateSchema studios and dates', () => {
  const body = (over = {}) => ({
    profile_id: A, location_ids: [A, B], role_label: 'Manager', starts_on: '2027-01-01',
    terms: {
      base: 1, tiers: terms.tiers, kpi_max: 1,
      kpis: [{ key: 'attendance', weight: 1, scope: 'combined', direction: 'higher_better', target: 60 }],
    },
    ...over,
  })
  const message = (r) => JSON.stringify(r.error.issues)
  it('accepts studios equal to the studios named in the tiers', () => {
    expect(incentivePlanCreateSchema.safeParse(body()).success).toBe(true)
  })
  it('rejects a covered studio that no tier has thresholds for', () => {
    const r = incentivePlanCreateSchema.safeParse(body({ location_ids: [A, B, C] }))
    expect(r.success).toBe(false)
    expect(message(r)).toContain(C)
  })
  it('rejects a tier studio the plan does not cover', () => {
    expect(incentivePlanCreateSchema.safeParse(body({ location_ids: [A] })).success).toBe(false)
  })
  it('rejects duplicate studios', () => {
    expect(incentivePlanCreateSchema.safeParse(body({ location_ids: [A, B, A] })).success).toBe(false)
  })
  it('rejects an end before the start, allows the same day', () => {
    expect(incentivePlanCreateSchema.safeParse(body({ ends_on: '2026-12-31' })).success).toBe(false)
    expect(incentivePlanCreateSchema.safeParse(body({ ends_on: '2027-01-01' })).success).toBe(true)
  })
})
