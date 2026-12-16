import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/incentive-measures', () => ({ loadPlanMeasures: vi.fn() }))
vi.mock('@/lib/incentive-events', async () => {
  const actual = await vi.importActual('@/lib/incentive-events')
  return { ...actual, quarterEvents: vi.fn() }
})

import { loadPlanMeasures } from '@/lib/incentive-measures'
import { quarterEvents } from '@/lib/incentive-events'
import { latestInputs } from '@/lib/incentive-inputs'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import {
  quarterKey, quarterBounds, planQuarters, enteredValues, scoreQuarter, scoreYear, storedMonthMeasures, withStoredMonths,
  quarterMissing, spanMonths,
} from './incentive-quarters.js'

// Made-up ids and round figures.
const A = '00000000-0000-4000-8000-0000000000a1'
const B = '00000000-0000-4000-8000-0000000000a2'
const PLAN = '00000000-0000-4000-8000-000000000201'
const rid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const plan = { id: PLAN, location_ids: [A, B], starts_on: '2026-01-01', ends_on: null }

const TERMS = {
  base: 1000,
  tiers: [{ tier: 1, supplement: 100, thresholds: { [A]: 10, [B]: 10 } }],
  kpi_max: 1000,
  kpis: [
    { key: 'coaching', weight: 0.2, scope: 'per_studio_half', direction: 'pass_fail' },
    { key: 'communication', weight: 0.2, scope: 'combined', direction: 'pass_fail' },
    { key: 'cleanliness', weight: 0.2, scope: 'combined', direction: 'higher_better', threshold: 70, target: 80, stretch: 90 },
    { key: 'cost_control', weight: 0.2, scope: 'combined', direction: 'higher_better', threshold: 80, target: 90, stretch: 100 },
    { key: 'churn', weight: 0.2, scope: 'combined', direction: 'lower_better', threshold: 6, target: 4, stretch: 2 },
  ],
}
const version = (terms, effective_from, n = 1) => ({ id: rid(300 + n), plan_id: PLAN, effective_from, terms, created_at: '2026-01-01T00:00:00Z' })

let seq = 0
const input = (kind, period, value, location_id = null) => ({
  id: rid(700 + (++seq)), plan_id: PLAN, kind, location_id, period, value, entered_at: '2026-04-02T10:00:00Z',
})
/** Every entered figure of 2026-Q1 for TERMS, the gate passed unless `gate` says otherwise. */
const q1Inputs = ({ gate = { minimum: 100, result: 200 }, coachingB = true } = {}) => [
  input('coaching', '2026-Q1', { passed: true }, A),
  ...(coachingB ? [input('coaching', '2026-Q1', { passed: true }, B)] : []),
  ...['2026-01', '2026-02', '2026-03'].map((m) => input('communication', m, { passed: true })),
  ...['2026-01', '2026-02', '2026-03'].map((m) => input('cleanliness', m, { score: 80 })),
  input('cost_control', '2026-Q1', { on_time_pct: 90, late_flagged: true, staff_costs_within_plan: true }),
  ...(gate ? [input('profit_gate', '2026-Q1', gate)] : []),
]
const monthCounts = (num) => [{ num, den: 100 }, { num, den: 100 }, { num, den: 100 }]
const measures = (churnNum = 3) => ({
  month: '2026-03-01',
  quarter: { from: '2026-01-01', to: '2026-03-31' },
  byLocation: {
    [A]: { qualifying: 10, counts: { churn: monthCounts(churnNum), arrears: null, attendance: null, trial: null } },
    [B]: { qualifying: 10, counts: { churn: monthCounts(churnNum), arrears: null, attendance: null, trial: null } },
  },
  unknown: [],
})

beforeEach(() => {
  vi.clearAllMocks()
  loadPlanMeasures.mockResolvedValue(measures())
  quarterEvents.mockResolvedValue([])
})

describe('quarter keys', () => {
  it('names the quarter a day falls in and its bounds', () => {
    expect(quarterKey('2026-05-15')).toBe('2026-Q2')
    expect(quarterKey('2026-12-31')).toBe('2026-Q4')
    expect(quarterBounds('2026-Q1')).toEqual({ from: '2026-01-01', to: '2026-03-31', months: ['2026-01-01', '2026-02-01', '2026-03-01'] })
  })

  it('lists the year\'s quarters that overlap the plan, up to today\'s', () => {
    expect(planQuarters(plan, '2026-05-10')).toEqual([{ key: '2026-Q1', closed: true }, { key: '2026-Q2', closed: false }])
    expect(planQuarters({ ...plan, starts_on: '2026-04-15' }, '2026-08-01')).toEqual([{ key: '2026-Q2', closed: true }, { key: '2026-Q3', closed: false }])
    expect(planQuarters({ ...plan, ends_on: '2026-02-10' }, '2026-08-01')).toEqual([{ key: '2026-Q1', closed: true }])
  })
})

describe('enteredValues', () => {
  const comm = (months) => enteredValues(TERMS, latestInputs(months.map(([m, passed]) => input('communication', m, { passed }))), '2026-Q1', [A, B], null)

  it('passes communication when all three months passed, and waits while one is missing', () => {
    expect(comm([['2026-01', true], ['2026-02', true], ['2026-03', true]]).valuesByKpi.communication).toBe(true)
    expect(comm([['2026-01', true], ['2026-03', true]]).valuesByKpi.communication).toBeNull()
    expect(comm([['2026-01', true], ['2026-02', false]]).valuesByKpi.communication).toBe(false)
  })

  it('reads the profit gate as result against minimum, null when not entered', () => {
    const gate = (value) => enteredValues(TERMS, latestInputs(value ? [input('profit_gate', '2026-Q1', value)] : []), '2026-Q1', [A, B], null).profitGatePassed
    expect(gate({ minimum: 100, result: 100 })).toBe(true)
    expect(gate({ minimum: 100, result: 50 })).toBe(false)
    // A loss against a minimum of 0: missed.
    expect(gate({ minimum: 0, result: -1000 })).toBe(false)
    expect(gate(null)).toBeNull()
  })

  it('takes cleanliness as the mean of the quarter\'s months, null while one is missing', () => {
    const clean = (scores) => enteredValues(TERMS, latestInputs(scores.map(([m, score]) => input('cleanliness', m, { score }))), '2026-Q1', [A, B], null).valuesByKpi.cleanliness
    expect(clean([['2026-01', 70], ['2026-02', 80], ['2026-03', 90]])).toBe(80)
    expect(clean([['2026-01', 70], ['2026-02', 80]])).toBeNull()
  })

  it('leaves events out when no studio held one, and is unknown when the events could not be read', () => {
    const terms = { ...TERMS, kpis: [...TERMS.kpis.slice(0, 4), { key: 'events', weight: 0.2, scope: 'per_studio_half', direction: 'higher_better', target: 20, stretch: 40 }] }
    const none = enteredValues(terms, new Map(), '2026-Q1', [A, B], { eventsByLocation: { [A]: [], [B]: [] } })
    expect(none.leftOut).toEqual(['events'])
    const unread = enteredValues(terms, new Map(), '2026-Q1', [A, B], null)
    expect(unread.leftOut).toEqual([])
    expect(unread.valuesByKpi.events).toEqual({ [A]: null, [B]: null })
    const costed = enteredValues(terms, latestInputs([input('event_cost', `event:${rid(901)}`, { cost: 70 }, A)]), '2026-Q1', [A, B],
      { eventsByLocation: { [A]: [{ id: rid(901), sales: 100 }], [B]: [] } })
    expect(costed.valuesByKpi.events).toEqual({ [A]: { level: 'target', figure: 30 } })
  })
})

describe('scoreQuarter', () => {
  const db = () => createFakeDb({ tables: {} })
  const score = (rows, opts = {}) => scoreQuarter(db(), plan, [version(TERMS, '2026-01-01')], latestInputs(rows), '2026-Q1', { today: '2026-05-10', ...opts })

  it('scores a quarter with every KPI in and the gate passed', async () => {
    const q = await score(q1Inputs())
    expect(q).toMatchObject({ key: '2026-Q1', closed: true, terms_from: '2026-01-01', profit_gate: { passed: true }, unknown: [] })
    expect(q.quarter_total).toBe(1000)
    // A closed quarter reads its own three months, pinned.
    expect(loadPlanMeasures).toHaveBeenCalledWith(expect.anything(), plan, expect.objectContaining({ quarter: '2026-Q1' }))
  })

  it('has no total while the gate is not entered, and a known 0 when it was missed', async () => {
    const waiting = await score(q1Inputs({ gate: null }))
    expect(waiting.quarter_total).toBeNull()
    expect(waiting.profit_gate).toEqual({ passed: null })
    const missed = await score(q1Inputs({ gate: { minimum: 200, result: 100 } }))
    expect(missed.quarter_total).toBe(0)
    expect(missed.profit_gate).toEqual({ passed: false })
    const loss = await score(q1Inputs({ gate: { minimum: 0, result: -1000 } }))
    expect(loss.quarter_total).toBe(0)
    expect(loss.profit_gate).toEqual({ passed: false })
  })

  it('a per-studio coaching sign-off for one studio only leaves coaching and the total unknown', async () => {
    const q = await score(q1Inputs({ coachingB: false }))
    const coaching = q.kpis.find((k) => k.key === 'coaching')
    expect(coaching.earned).toBeNull()
    expect(coaching.level).toEqual({ [A]: 'target', [B]: null })
    expect(q.quarter_total).toBeNull()
  })

  it('a failed measures read for a closed quarter leaves its measured KPIs null and names it', async () => {
    loadPlanMeasures.mockRejectedValue(new Error('boom'))
    const q = await score(q1Inputs())
    expect(q.kpis.find((k) => k.key === 'churn').earned).toBeNull()
    expect(q.kpis.find((k) => k.key === 'coaching').earned).toBe(200)
    expect(q.unknown).toContain('measures')
    expect(q.quarter_total).toBeNull()
  })

  it('uses measures already read for the open quarter, never a second read', async () => {
    const q = await scoreQuarter(db(), plan, [version(TERMS, '2026-01-01')], new Map(), '2026-Q2', { today: '2026-05-10', measures: measures() })
    expect(q.closed).toBe(false)
    expect(loadPlanMeasures).not.toHaveBeenCalled()
    expect(q.kpis.find((k) => k.key === 'churn').level).toBe('target')
  })

  it('scores a quarter on the terms in force on its first day', async () => {
    const later = { ...TERMS, kpis: TERMS.kpis.map((k) => (k.key === 'cleanliness' ? { ...k, threshold: 90, target: 95, stretch: 99 } : k)) }
    const versions = [version(TERMS, '2026-01-01', 1), version(later, '2026-05-15', 2)]
    const rows = ['2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09'].map((m) => input('cleanliness', m, { score: 80 }))
    const q2 = await scoreQuarter(db(), plan, versions, latestInputs(rows), '2026-Q2', { today: '2026-10-10' })
    const q3 = await scoreQuarter(db(), plan, versions, latestInputs(rows), '2026-Q3', { today: '2026-10-10' })
    expect(q2.terms_from).toBe('2026-01-01')
    expect(q2.kpis.find((k) => k.key === 'cleanliness').level).toBe('target')
    expect(q3.terms_from).toBe('2026-05-15')
    expect(q3.kpis.find((k) => k.key === 'cleanliness').level).toBe('none')
  })

  it('renormalises the quarter when events are left out: the other KPIs at target give the full amount', async () => {
    const terms = {
      ...TERMS,
      kpis: [
        { key: 'coaching', weight: 0.8, scope: 'combined', direction: 'pass_fail' },
        { key: 'events', weight: 0.2, scope: 'per_studio_half', direction: 'higher_better', target: 20, stretch: 40 },
      ],
    }
    quarterEvents.mockResolvedValue([]) // neither studio held an event
    const rows = [input('coaching', '2026-Q1', { passed: true }), input('profit_gate', '2026-Q1', { minimum: 100, result: 200 })]
    const q = await scoreQuarter(db(), plan, [version(terms, '2026-01-01')], latestInputs(rows), '2026-Q1', { today: '2026-05-10' })
    expect(q.kpis.find((k) => k.key === 'events')).toMatchObject({ left_out: true, earned: null })
    expect(q.kpis.find((k) => k.key === 'coaching').earned).toBe(1000)
    expect(q.quarter_total).toBe(1000)
  })

  it('gives each studio\'s churn per month of the quarter, for the communication sign-off (INCPLAN.2)', async () => {
    loadPlanMeasures.mockResolvedValue(measures(3))
    const q = await score(q1Inputs())
    expect(q.churn_by_month).toEqual({
      [A]: { '2026-01': 3, '2026-02': 3, '2026-03': 3 },
      [B]: { '2026-01': 3, '2026-02': 3, '2026-03': 3 },
    })
    // The open quarter's months so far; an unread month is null, never 0.
    const open = await scoreQuarter(db(), plan, [version(TERMS, '2026-01-01')], new Map(), '2026-Q2', {
      today: '2026-05-10',
      measures: { ...measures(), byLocation: { [A]: { counts: { churn: [{ num: 1, den: 40 }, { num: 2, den: 40 }] } }, [B]: { counts: { churn: null } } } },
    })
    expect(open.churn_by_month).toEqual({
      [A]: { '2026-04': 2.5, '2026-05': 5, '2026-06': null },
      [B]: { '2026-04': null, '2026-05': null, '2026-06': null },
    })
  })

  it('lists the quarter\'s counted events with their studio and sales, null when not read (INCPLAN.2)', async () => {
    const terms = { ...TERMS, kpis: [...TERMS.kpis.slice(0, 4), { key: 'events', weight: 0.2, scope: 'per_studio_half', direction: 'higher_better', target: 20, stretch: 40 }] }
    quarterEvents.mockImplementation(async (_db, loc) => (loc === A ? [{ id: rid(901), name: 'Made-up race', race_date: '2026-02-07', sales: 1000 }] : []))
    const q = await scoreQuarter(db(), plan, [version(terms, '2026-01-01')], latestInputs(q1Inputs()), '2026-Q1', { today: '2026-05-10' })
    expect(q.events).toEqual([{ id: rid(901), name: 'Made-up race', race_date: '2026-02-07', sales: 1000, location_id: A }])
    quarterEvents.mockRejectedValue(new Error('boom'))
    const failed = await scoreQuarter(db(), plan, [version(terms, '2026-01-01')], latestInputs(q1Inputs()), '2026-Q1', { today: '2026-05-10' })
    expect(failed.events).toBeNull()
  })

  it('names a failed events read and leaves the events KPI unknown, never left out', async () => {
    quarterEvents.mockRejectedValue(new Error('boom'))
    const terms = { ...TERMS, kpis: [...TERMS.kpis.slice(0, 4), { key: 'events', weight: 0.2, scope: 'combined', direction: 'higher_better', target: 20, stretch: 40 }] }
    const q = await scoreQuarter(db(), plan, [version(terms, '2026-01-01')], latestInputs(q1Inputs()), '2026-Q1', { today: '2026-05-10' })
    expect(q.unknown).toContain('events')
    expect(q.kpis.find((k) => k.key === 'events').earned).toBeNull()
    expect(q.quarter_total).toBeNull()
  })
})

describe('scoreYear', () => {
  // Coaching passed is 800 of 1000; communication failed is 0.
  const EIGHT = {
    ...TERMS,
    kpis: [
      { key: 'coaching', weight: 0.8, scope: 'combined', direction: 'pass_fail' },
      { key: 'communication', weight: 0.2, scope: 'combined', direction: 'pass_fail' },
    ],
  }
  const rows = (gate) => [
    input('coaching', '2026-Q1', { passed: true }),
    ...['2026-01', '2026-02', '2026-03'].map((m) => input('communication', m, { passed: false })),
    ...(gate ? [input('profit_gate', '2026-Q1', { minimum: 100, result: 200 })] : []),
  ]
  const dbWith = (inputs) => createFakeDb({
    tables: { incentive_plan_versions: [version(EIGHT, '2026-01-01')], incentive_inputs: inputs },
  })

  it('gives a quarter of the closed quarters\' total as the bonus so far', async () => {
    const y = await scoreYear(dbWith(rows(true)), plan, { today: '2026-05-10' })
    expect(y.quarters.map((q) => [q.key, q.closed, q.quarter_total])).toEqual([['2026-Q1', true, 800], ['2026-Q2', false, null]])
    expect(y.bonus_so_far).toEqual({ amount: 200, quarters: 1, of: 4 })
    expect(y.year_bonus).toBeNull()
  })

  it('has no bonus so far while a closed quarter is not known', async () => {
    const y = await scoreYear(dbWith(rows(false)), plan, { today: '2026-05-10' })
    expect(y.bonus_so_far).toEqual({ amount: null, quarters: 1, of: 4 })
  })

  it('throws when the plan\'s inputs cannot be read (the caller decides what unknown means)', async () => {
    const db = createFakeDb({ tables: { incentive_plan_versions: [version(EIGHT, '2026-01-01')] }, errors: { incentive_inputs: { select: { message: 'boom' } } } })
    await expect(scoreYear(db, plan, { today: '2026-05-10' })).rejects.toThrow(/inputs/)
  })
})

describe('storedMonthMeasures (INCPLAN.3)', () => {
  const A = '00000000-0000-4000-8000-0000000000a1'
  const B = '00000000-0000-4000-8000-0000000000a2'
  const P = '00000000-0000-4000-8000-000000000201'
  const fig = (over = {}) => ({ cancellations: 1, startActive: 50, churnPct: 2, behind: 5, active: 50, arrearsPct: 10, ...over })
  const row = (month, figs, status = 'locked') => ({ plan_id: P, month, status, figures: { figures: figs } })

  it('takes churn and arrears from the locked months, an entered count included', () => {
    const plan = { id: P, location_ids: [A, B], starts_on: '2027-01-01', ends_on: null }
    const rows = [
      row('2027-01-01', { [A]: fig(), [B]: fig() }),
      // The member record failed for B in February; the count was entered, and the month stored it.
      row('2027-02-01', { [A]: fig(), [B]: fig({ cancellations: 2, churnPct: 4 }) }),
      row('2027-03-01', { [A]: fig(), [B]: fig() }),
    ]
    const out = storedMonthMeasures(plan, rows, '2027-Q1')
    expect(out.unlocked).toEqual([])
    expect(out.byLocation[B].churnPct).toBe(2.67)
    expect(out.byLocation[B].counts.churn).toEqual([{ num: 1, den: 50 }, { num: 2, den: 50 }, { num: 1, den: 50 }])
    expect(out.byLocation[A].arrearsPct).toBe(10)
  })

  it('counts only the months inside the plan\'s span, and names a month not locked', () => {
    const plan = { id: P, location_ids: [A], starts_on: '2027-02-10', ends_on: null }
    const rows = [row('2027-02-01', { [A]: fig() }), row('2027-03-01', { [A]: fig() }, 'provisional')]
    const out = storedMonthMeasures(plan, rows, '2027-Q1')
    expect(out.unlocked).toEqual(['2027-03-01'])
    expect(out.byLocation[A].churnPct).toBeNull()
    expect(out.byLocation[A].counts.churn).toBeNull()
  })

  it('drops a not-applicable month from the mean and the counts; all three leave the KPI out there', () => {
    const plan = { id: P, location_ids: [A, B], starts_on: '2027-01-01', ends_on: null }
    const na = fig({ cancellations: 0, startActive: 0, churnPct: null, notApplicable: ['churn'] })
    const rows = [
      row('2027-01-01', { [A]: fig({ churnPct: 2 }), [B]: na }),
      row('2027-02-01', { [A]: na, [B]: na }),
      row('2027-03-01', { [A]: fig({ churnPct: 4, cancellations: 2 }), [B]: na }),
    ]
    const out = storedMonthMeasures(plan, rows, '2027-Q1')
    expect(out.byLocation[A].churnPct).toBe(3)
    expect(out.byLocation[A].counts.churn).toEqual([{ num: 1, den: 50 }, { num: 2, den: 50 }])
    expect(out.byLocation[A].leftOut).toEqual([])
    expect(out.byLocation[B].leftOut).toEqual(['churn'])
    expect(out.byLocation[B].churnPct).toBeNull()
    // Arrears was applicable every month at both.
    expect(out.byLocation[B].arrearsPct).toBe(10)
  })

  it('withStoredMonths keeps the live attendance and drops the live member unknowns', () => {
    const live = { byLocation: { [A]: { attendancePct: 60, counts: { attendance: { num: 6, den: 10 }, churn: null } } }, unknown: ['members:x:2027-01', 'attendance:y'] }
    const stored = { byLocation: { [A]: { churnPct: 2, arrearsPct: 0, counts: { churn: [{ num: 1, den: 50 }], arrears: null } } } }
    const out = withStoredMonths(live, stored)
    expect(out.byLocation[A]).toMatchObject({ attendancePct: 60, churnPct: 2, counts: { attendance: { num: 6, den: 10 }, churn: [{ num: 1, den: 50 }] } })
    expect(out.unknown).toEqual(['attendance:y'])
  })
})

describe('a plan that starts or ends mid-quarter (INCPLAN.3)', () => {
  const db = () => createFakeDb({ tables: {} })
  const twoMonths = (from, to) => ({
    month: to,
    quarter: { from, to },
    byLocation: {
      [A]: { qualifying: 10, counts: { churn: [{ num: 3, den: 100 }, { num: 3, den: 100 }], arrears: null, attendance: null, trial: null } },
      [B]: { qualifying: 10, counts: { churn: [{ num: 3, den: 100 }, { num: 3, den: 100 }], arrears: null, attendance: null, trial: null } },
    },
    unknown: [],
  })
  const quarterRows = (key, months, { comm = [true, true] } = {}) => [
    input('coaching', key, { passed: true }, A),
    input('coaching', key, { passed: true }, B),
    ...months.map((m, i) => input('communication', m, { passed: comm[i] })),
    ...months.map((m) => input('cleanliness', m, { score: 80 })),
    input('cost_control', key, { on_time_pct: 90, late_flagged: true, staff_costs_within_plan: true }),
    input('profit_gate', key, { minimum: 100, result: 200 }),
  ]

  it('scores a plan starting 1 February over February and March, and its Q1 can lock', async () => {
    const feb = { ...plan, starts_on: '2026-02-01' }
    expect(spanMonths(feb, '2026-Q1')).toEqual(['2026-02-01', '2026-03-01'])
    loadPlanMeasures.mockResolvedValue(twoMonths('2026-01-01', '2026-03-31'))
    const q = await scoreQuarter(db(), feb, [version(TERMS, '2026-02-01')], latestInputs(quarterRows('2026-Q1', ['2026-02', '2026-03'])), '2026-Q1', { today: '2026-05-10' })
    // Communication: both months inside the plan passed, so the quarter passes; January is never asked.
    expect(q.kpis.find((k) => k.key === 'communication').values).toBe(true)
    expect(q.kpis.find((k) => k.key === 'cleanliness').values).toBe(80)
    expect(q.quarter_total).toBe(1000)
    expect(q.churn_by_month[A]).toEqual({ '2026-02': 3, '2026-03': 3 })
    expect(quarterMissing(q, feb.location_ids)).toEqual([])
    // Its months for the lock are February and March: both locked, nothing waits.
    const fig = { cancellations: 3, startActive: 100, churnPct: 3, behind: 0, active: 100, arrearsPct: 0 }
    const stored = storedMonthMeasures(feb, ['2026-02-01', '2026-03-01'].map((month) => ({ plan_id: PLAN, month, status: 'locked', figures: { figures: { [A]: fig, [B]: fig } } })), '2026-Q1')
    expect(stored.unlocked).toEqual([])
    expect(stored.byLocation[A].counts.churn).toHaveLength(2)
  })

  it('fails communication when one month inside the plan failed', () => {
    const feb = { ...plan, starts_on: '2026-02-01' }
    const v = enteredValues(TERMS, latestInputs(quarterRows('2026-Q1', ['2026-02', '2026-03'], { comm: [true, false] })), '2026-Q1', [A, B], null, { months: spanMonths(feb, '2026-Q1') })
    expect(v.valuesByKpi.communication).toBe(false)
  })

  it('scores a plan ending 15 November over October and November, its events to the 15th', async () => {
    const events = { ...TERMS, kpis: [...TERMS.kpis.slice(0, 4), { key: 'events', weight: 0.2, scope: 'per_studio_half', direction: 'higher_better', target: 20, stretch: 40 }] }
    const nov = { ...plan, ends_on: '2026-11-15' }
    expect(spanMonths(nov, '2026-Q4')).toEqual(['2026-10-01', '2026-11-01'])
    loadPlanMeasures.mockResolvedValue(twoMonths('2026-10-01', '2026-12-31'))
    const q = await scoreQuarter(db(), nov, [version(events, '2026-01-01')], latestInputs(quarterRows('2026-Q4', ['2026-10', '2026-11'])), '2026-Q4', { today: '2027-01-10' })
    expect(quarterEvents).toHaveBeenCalledWith(expect.anything(), A, { from: '2026-10-01', to: '2026-11-15' })
    expect(quarterEvents).toHaveBeenCalledWith(expect.anything(), B, { from: '2026-10-01', to: '2026-11-15' })
    expect(q.kpis.find((k) => k.key === 'communication').values).toBe(true)
    expect(q.churn_by_month[B]).toEqual({ '2026-10': 3, '2026-11': 3 })
    expect(q.unknown).toEqual([])
  })

  it('works a plan starting 1 May\'s year bonus out over its own three quarters', async () => {
    const may = { ...plan, starts_on: '2026-05-01' }
    const EIGHT = { ...TERMS, kpi_max: 1000 }
    const locked = (quarter, total) => ({ plan_id: PLAN, quarter, status: 'locked', figures: { terms_from: '2026-05-01', kpis: [] }, total, locked_at: '2027-01-05T10:00:00Z' })
    const args = { today: '2027-01-10', year: 2026, versions: [version(EIGHT, '2026-05-01')], inputs: new Map(), monthResults: [] }
    const y = await scoreYear(db(), may, { ...args, quarterResults: [locked('2026-Q2', 300), locked('2026-Q3', 600), locked('2026-Q4', 900)] })
    expect(y.quarters.map((q) => q.key)).toEqual(['2026-Q2', '2026-Q3', '2026-Q4'])
    expect(y.bonus_so_far).toEqual({ amount: 600, quarters: 3, of: 3 })
    expect(y.year_bonus).toBe(600)
    expect(y.year_bonus_due).toBe(600)
    // With one of its three quarters not locked, nothing is due yet; the bonus so far is still over three.
    const two = await scoreYear(db(), may, { ...args, quarterResults: [locked('2026-Q2', 300), locked('2026-Q3', 600)] })
    expect(two.year_bonus_due).toBeNull()
  })
})
