// INCPLAN.2 — one day judges a figure's terms everywhere: the first day of its quarter. A version
// that starts mid-quarter must not leave the quarter unscoreable: the entry route takes what the
// quarter's terms ask for, Needs you lists it, and the quarter scores. Made-up ids and figures.
import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { planState, termsDayForPeriod, quarterSpan, spanMonths } from './incentive-periods'
import { writeInput, latestInputs, loadInputs } from './incentive-inputs'
import { needsYouItems } from './incentive-needs-you'
import { scoreQuarter } from './incentive-quarters'

const rid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ORG = rid(1)
const A = rid(11)
const B = rid(12)
const PLAN = rid(201)
const ADMIN = rid(901)

describe('termsDayForPeriod', () => {
  it('is the first day of the quarter a month, quarter or event falls in', () => {
    expect(termsDayForPeriod('2026-Q2')).toBe('2026-04-01')
    expect(termsDayForPeriod('2026-05')).toBe('2026-04-01')
    expect(termsDayForPeriod('2026-12')).toBe('2026-10-01')
    expect(termsDayForPeriod('2026-01')).toBe('2026-01-01')
    expect(termsDayForPeriod(`event:${rid(801)}`, '2026-08-20')).toBe('2026-07-01')
  })
  it('is null for a period with no quarter (the caller uses today)', () => {
    expect(termsDayForPeriod('plan')).toBeNull()
    expect(termsDayForPeriod('m2')).toBeNull()
    expect(termsDayForPeriod('2026-06-30')).toBeNull()
    expect(termsDayForPeriod(`event:${rid(801)}`, null)).toBeNull()
  })
})

describe('planState', () => {
  it('is ended by status or a passed last day, ending until then', () => {
    expect(planState({ status: 'ended', ends_on: '2027-01-01' }, '2026-12-01')).toBe('ended')
    expect(planState({ status: 'active', ends_on: '2026-12-31' }, '2027-01-01')).toBe('ended')
    expect(planState({ status: 'active', ends_on: '2026-12-31' }, '2026-12-31')).toBe('ending')
    expect(planState({ status: 'active', ends_on: null }, '2026-12-31')).toBe('active')
  })
})

describe('a version that starts mid-quarter', () => {
  const cleanliness = (scope) => ({ key: 'cleanliness', weight: 0.5, scope, direction: 'higher_better', threshold: 70, target: 80, stretch: 90 })
  const coaching = { key: 'coaching', weight: 0.5, scope: 'combined', direction: 'pass_fail' }
  const terms = (kpis) => ({ base: 1000, tiers: [{ tier: 1, supplement: 100, thresholds: { [A]: 10, [B]: 10 } }], kpi_max: 1000, kpis })
  const plan = { id: PLAN, organization_id: ORG, profile_id: rid(101), location_ids: [A, B], starts_on: '2026-01-01', ends_on: null, status: 'active' }

  // From 1 May, cleanliness is per studio (or, in the second case, gone): Q2 still runs on April's terms.
  const cases = [
    ['changes cleanliness from combined to per studio', terms([cleanliness('per_studio_half'), coaching])],
    ['removes cleanliness', terms([{ ...coaching, weight: 1 }])],
  ]
  for (const [name, mayTerms] of cases) {
    it(`${name}: May's studio-less cleanliness is taken, listed, and Q2 scores`, async () => {
      const versions = [
        { id: rid(301), plan_id: PLAN, effective_from: '2026-01-01', terms: terms([cleanliness('combined'), coaching]), created_at: '2026-01-01T00:00:00Z' },
        { id: rid(302), plan_id: PLAN, effective_from: '2026-05-01', terms: mayTerms, created_at: '2026-04-20T00:00:00Z' },
      ]
      const db = createFakeDb({
        tables: { incentive_plans: [plan], incentive_plan_versions: versions, incentive_inputs: [], incentive_month_results: [], locations: [] },
      })
      const today = '2026-07-05'

      // Needs you lists what Q2's score reads: studio-less cleanliness for each month, coaching, the gate.
      const due = needsYouItems({ plan, versions, inputs: new Map(), today })
      for (const m of ['2026-04', '2026-05', '2026-06']) {
        expect(due.find((i) => i.kind === 'cleanliness' && i.period === m && i.location_id === null)).toBeTruthy()
        expect(due.find((i) => i.kind === 'cleanliness' && i.period === m && i.location_id !== null)).toBeUndefined()
      }
      expect(due.find((i) => i.kind === 'coaching' && i.period === '2026-Q2')).toBeTruthy()

      // The route takes each, as the form sends it (no studio, the quarter's terms).
      const post = (body) => writeInput(db, { user: { id: ADMIN }, plan, body, today })
      for (const m of ['2026-04', '2026-05', '2026-06']) {
        expect((await post({ kind: 'cleanliness', period: m, value: { score: 80 } })).status).toBe(201)
      }
      // A studio on May's cleanliness is refused: Q2's terms say combined.
      expect((await post({ kind: 'cleanliness', period: '2026-05', location_id: A, value: { score: 80 } })).status).toBe(400)
      expect((await post({ kind: 'coaching', period: '2026-Q2', value: { passed: true } })).status).toBe(201)
      expect((await post({ kind: 'profit_gate', period: '2026-Q2', value: { minimum: 100, result: 200 } })).status).toBe(201)

      // Nothing left due for Q2, and Q2 scores.
      const latest = latestInputs(await loadInputs(db, [PLAN]))
      expect(needsYouItems({ plan, versions, inputs: latest, today }).filter((i) => ['2026-04', '2026-05', '2026-06', '2026-Q2'].includes(i.period))).toEqual([])
      const q = await scoreQuarter(db, plan, versions, latest, '2026-Q2', { today, measures: { byLocation: {}, unknown: [] } })
      expect(q.terms_from).toBe('2026-01-01')
      expect(q.kpis.find((k) => k.key === 'cleanliness').values).toBe(80)
      expect(q.quarter_total).toBe(1000)
    })
  }
})

describe('spanMonths and quarterSpan (INCPLAN.3)', () => {
  const span = (starts_on, ends_on = null) => ({ starts_on, ends_on })

  it('keeps a month any of whose days is inside the plan', () => {
    expect(spanMonths(span('2027-02-01'), '2027-Q1')).toEqual(['2027-02-01', '2027-03-01'])
    expect(spanMonths(span('2027-02-15'), '2027-Q1')).toEqual(['2027-02-01', '2027-03-01'])
    expect(spanMonths(span('2027-01-01', '2027-11-15'), '2027-Q4')).toEqual(['2027-10-01', '2027-11-01'])
    expect(spanMonths(span('2027-01-01', '2027-10-31'), '2027-Q4')).toEqual(['2027-10-01'])
    expect(spanMonths(span('2027-01-01'), '2027-Q2')).toEqual(['2027-04-01', '2027-05-01', '2027-06-01'])
  })

  it('has no months for a quarter wholly outside the plan', () => {
    expect(spanMonths(span('2027-05-01'), '2027-Q1')).toEqual([])
    expect(spanMonths(span('2027-01-01', '2027-06-30'), '2027-Q3')).toEqual([])
    expect(quarterSpan(span('2027-05-01'), '2027-Q1')).toBeNull()
  })

  it('gives the days of the quarter inside the plan, both ends included', () => {
    expect(quarterSpan(span('2027-01-01', '2027-11-15'), '2027-Q4')).toEqual({ from: '2027-10-01', to: '2027-11-15', months: ['2027-10-01', '2027-11-01'] })
    expect(quarterSpan(span('2027-02-15'), '2027-Q1')).toEqual({ from: '2027-02-15', to: '2027-03-31', months: ['2027-02-01', '2027-03-01'] })
    expect(quarterSpan(span('2026-06-01'), '2027-Q1')).toEqual({ from: '2027-01-01', to: '2027-03-31', months: ['2027-01-01', '2027-02-01', '2027-03-01'] })
  })
})

describe('nextMonth and nextQuarter', () => {
  it('steps a month and a quarter, across the turn of the year', async () => {
    const { nextMonth, nextQuarter } = await import('./incentive-periods.js')
    expect(nextMonth('2027-01-01')).toBe('2027-02-01')
    expect(nextMonth('2027-12-01')).toBe('2028-01-01')
    expect(nextQuarter('2027-Q2')).toBe('2027-Q3')
    expect(nextQuarter('2027-Q4')).toBe('2028-Q1')
  })
})
