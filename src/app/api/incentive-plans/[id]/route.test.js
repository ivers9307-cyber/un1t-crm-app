import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/auth', async () => {
  const actual = await vi.importActual('@/lib/auth')
  return { ...actual, getCurrentUser: vi.fn() }
})
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/incentive-measures', () => ({ loadPlanMeasures: vi.fn() }))
vi.mock('@/lib/incentive-members', async () => {
  const actual = await vi.importActual('@/lib/incentive-members')
  return { ...actual, memberCountsOn: vi.fn() }
})

import { GET } from './route'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { loadPlanMeasures } from '@/lib/incentive-measures'
import { memberCountsOn } from '@/lib/incentive-members'
import { createFakeDb } from '../../../../../tests/helpers/fake-db.js'
import {
  ORG_B, LOC_1, LOC_2, LOC_X, ME, OTHER, ADMIN, PLAN_1, PLAN_B, TERMS, person, admin, planRow, versionRow, ctx,
} from '../../../../../tests/helpers/incentive-routes.js'

const MONTH = '2026-12-01'
const measures = (over = {}) => ({
  month: MONTH,
  quarter: { from: '2026-10-01', to: '2026-12-31' },
  byLocation: {
    [LOC_1]: { qualifying: 160, churnPct: 3, arrearsPct: 1, attendancePct: 65, trialPct: 20, counts: { churn: { num: 3, den: 100 }, arrears: { num: 1, den: 100 }, attendance: { num: 65, den: 100 }, trial: { num: 2, den: 10 } }, today: '2026-12-15', month: MONTH },
    [LOC_2]: { qualifying: 130, churnPct: 5, arrearsPct: 1, attendancePct: 55, trialPct: 20, counts: { churn: { num: 5, den: 100 }, arrears: { num: 1, den: 100 }, attendance: { num: 55, den: 100 }, trial: { num: 2, den: 10 } }, today: '2026-12-15', month: MONTH },
  },
  unknown: [],
  ...over,
})

function setup(user, { plans = [planRow({ starts_on: '2026-12-01' })], results = [], quarterResults = [], versions = [versionRow()], inputs = [], errors } = {}) {
  const db = createFakeDb({
    tables: {
      incentive_plans: plans,
      incentive_plan_versions: versions,
      incentive_month_results: results,
      incentive_quarter_results: quarterResults,
      incentive_inputs: inputs,
      profiles: [{ id: ME, full_name: 'Test Person' }],
      locations: [{ id: LOC_1, timezone: 'UTC' }, { id: LOC_2, timezone: 'UTC' }],
    },
    ...(errors ? { errors } : {}),
  })
  createServerClient.mockReturnValue(db)
  getCurrentUser.mockResolvedValue(user)
  return db
}
const get = (id = PLAN_1) => GET(new Request(`http://x/api/incentive-plans/${id}`), ctx(id))

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T10:00:00Z') })
  loadPlanMeasures.mockResolvedValue(measures())
  // Month ends before today: no member at either studio reaches a tier unless a test says so.
  memberCountsOn.mockResolvedValue({ ok: true, active: 0, behind: 0, qualifying: 0 })
})
afterEach(() => vi.useRealTimers())

describe('GET /api/incentive-plans/[id] access', () => {
  it('401 without a session', async () => {
    setup(null)
    expect((await get()).status).toBe(401)
  })
  it('200 for an organisation admin', async () => {
    setup(admin())
    expect((await get()).status).toBe(200)
  })
  it('404 for an admin of another organisation', async () => {
    setup(admin({ orgAdminOrgIds: [ORG_B] }))
    expect((await get()).status).toBe(404)
  })
  it('200 for an owner at every covered studio', async () => {
    setup(person({ id: OTHER, rolesByLocation: { [LOC_1]: 'owner', [LOC_2]: 'owner' } }))
    expect((await get()).status).toBe(200)
  })
  it('404 for an owner at one of two studios', async () => {
    setup(person({ id: OTHER, rolesByLocation: { [LOC_1]: 'owner', [LOC_2]: 'head_coach' } }))
    expect((await get()).status).toBe(404)
  })
  it('200 for staff on their own active plan, 404 on someone else\'s', async () => {
    setup(person())
    expect((await get()).status).toBe(200)
    setup(person({ id: OTHER }))
    expect((await get()).status).toBe(404)
  })
  it('404 for a staff member on their own ended plan', async () => {
    setup(person(), { plans: [planRow({ status: 'ended' })] })
    expect((await get()).status).toBe(404)
  })
  it('200 for staff whose plan ends tomorrow, 404 once its last day has passed (status still active)', async () => {
    setup(person(), { plans: [planRow({ ends_on: '2026-12-16' })] })
    expect((await get()).status).toBe(200)
    setup(person(), { plans: [planRow({ ends_on: '2026-12-14' })] })
    expect((await get()).status).toBe(404)
    setup(admin(), { plans: [planRow({ ends_on: '2026-12-14' })] })
    expect((await get()).status).toBe(200)
  })
  it('404 for a contractor on their own plan', async () => {
    setup(person({ employment_type: 'contractor' }))
    expect((await get()).status).toBe(404)
  })
  it('404 for a plan that does not exist, a plan of another organisation and a bad id', async () => {
    setup(admin(), { plans: [planRow({ id: PLAN_B, organization_id: ORG_B, location_ids: [LOC_X] })] })
    expect((await get(PLAN_B)).status).toBe(404)
    expect((await get(PLAN_1)).status).toBe(404)
    expect((await get('nope')).status).toBe(404)
  })
})

describe('GET /api/incentive-plans/[id] answer', () => {
  it('scores each KPI per studio from the live figures', async () => {
    setup(admin())
    const body = await (await get()).json()
    expect(body.success).toBe(true)
    const churn = body.data.kpis.find((k) => k.key === 'churn')
    expect(churn.level).toEqual({ [LOC_1]: 'target', [LOC_2]: 'threshold' })
    // 500 share: half each; 250 * 1 + 250 * 0.5
    expect(churn.earned).toBe(375)
    const attendance = body.data.kpis.find((k) => k.key === 'attendance')
    expect(attendance.level).toBe('target') // mean 60
    expect(body.data.person.name).toBe('Test Person')
    expect(body.data.version.terms.base).toBe(4000)
    expect(body.data.quarter_total).toBeNull() // profit gate not tracked yet
  })

  it('a plan in its first month pays tier 0: base only', async () => {
    setup(admin())
    const { data } = await (await get()).json()
    expect(data.paid_tier).toBe(0)
    expect(data.pay).toMatchObject({ base: 4000, supplement: 0, total: 4000 })
  })

  const twoMonthsAgo = () => ({ plans: [planRow({ starts_on: '2026-10-01' })] })
  const countsBy = (map) => memberCountsOn.mockImplementation(async (_db, loc, day) => map(loc, day))

  it('a plan started two months ago is paid the tier its last month end reached', async () => {
    // October end: tier 1 at both studios (100 / 80). November end: tier 2 (150 / 120).
    countsBy((loc, day) => (day === '2026-10-31'
      ? { ok: true, active: 1, behind: 0, qualifying: loc === LOC_1 ? 100 : 80 }
      : { ok: true, active: 1, behind: 0, qualifying: loc === LOC_1 ? 150 : 120 }))
    setup(admin(), twoMonthsAgo())
    const { data } = await (await get()).json()
    expect(data.paid_tier).toBe(2)
    expect(data.pay).toMatchObject({ base: 4000, supplement: 400, total: 4400 })
    expect(data.tier_history.map((h) => h.paidTier)).toEqual([0, 1, 2])
  })

  it('the same plan with a count it could not read has no paid tier and no pay beyond the base', async () => {
    countsBy((loc, day) => (loc === LOC_2 && day === '2026-11-30'
      ? { ok: false, active: null, behind: null, qualifying: null }
      : { ok: true, active: 1, behind: 0, qualifying: 500 }))
    setup(admin(), twoMonthsAgo())
    const { data } = await (await get()).json()
    expect(data.paid_tier).toBeNull()
    expect(data.pay).toMatchObject({ base: 4000, supplement: null, total: null })
  })

  it('an unknown month two months back also leaves the paid tier and the pay unknown', async () => {
    // Plan from September: Sep end unknown, Oct and Nov ends known and high. Tomorrow's tier still
    // depends on the unknown September, so nothing is paid as a guess.
    countsBy((loc, day) => (day === '2026-09-30'
      ? { ok: false, active: null, behind: null, qualifying: null }
      : { ok: true, active: 1, behind: 0, qualifying: 500 }))
    setup(admin(), { plans: [planRow({ starts_on: '2026-09-01' })] })
    const { data } = await (await get()).json()
    expect(data.paid_tier).toBeNull()
    expect(data.pay).toMatchObject({ base: 4000, supplement: null, total: null })
  })

  it('a locked month result is used instead of a live read', async () => {
    setup(admin(), {
      ...twoMonthsAgo(),
      results: [
        { id: '00000000-0000-4000-8000-000000000501', plan_id: PLAN_1, month: '2026-10-01', status: 'locked', tier: 1, figures: {} },
        { id: '00000000-0000-4000-8000-000000000502', plan_id: PLAN_1, month: '2026-11-01', status: 'locked', tier: 2, figures: {} },
      ],
    })
    const { data } = await (await get()).json()
    expect(data.paid_tier).toBe(2)
    expect(memberCountsOn).not.toHaveBeenCalled()
  })

  it('pools a combined KPI across studios of different sizes, not the mean of their rates', async () => {
    const m = measures()
    m.byLocation[LOC_1].counts = { churn: null, arrears: null, attendance: { num: 90, den: 100 }, trial: null }
    m.byLocation[LOC_2].counts = { churn: null, arrears: null, attendance: { num: 100, den: 400 }, trial: null }
    m.byLocation[LOC_1].attendancePct = 90
    m.byLocation[LOC_2].attendancePct = 25
    loadPlanMeasures.mockResolvedValue(m)
    setup(admin())
    const { data } = await (await get()).json()
    const att = data.kpis.find((k) => k.key === 'attendance')
    expect(att.values).toBe(38) // 190 / 500, not the mean 57.5
    expect(att.level).toBe('none')
  })

  it('a combined KPI is null when one studio\'s counts are unknown', async () => {
    const m = measures()
    m.byLocation[LOC_1].counts = { churn: null, arrears: null, attendance: { num: 90, den: 100 }, trial: null }
    m.byLocation[LOC_2].counts = { churn: null, arrears: null, attendance: null, trial: null }
    loadPlanMeasures.mockResolvedValue(m)
    setup(admin())
    const att = (await (await get()).json()).data.kpis.find((k) => k.key === 'attendance')
    expect(att.values).toBeNull()
    expect(att.earned).toBeNull()
  })

  it('pays the base plus the tier supplement, whole cents, tier none in a first month', async () => {
    setup(admin())
    const { data } = await (await get()).json()
    expect(data.paid_tier).toBe(0) // the live tier sets NEXT month's pay
    expect(data.pay).toMatchObject({ base: 4000, supplement: 0, total: 4000 })
    expect(data.tier_history).toHaveLength(1)
  })

  it('a failed measure read still answers 200 with that KPI null', async () => {
    const m = measures()
    m.byLocation[LOC_1].churnPct = null
    m.byLocation[LOC_1].qualifying = null
    m.unknown = ['members:' + LOC_1 + ':2026-12']
    loadPlanMeasures.mockResolvedValue(m)
    setup(admin())
    const res = await get()
    expect(res.status).toBe(200)
    const { data } = await res.json()
    const churn = data.kpis.find((k) => k.key === 'churn')
    expect(churn.level[LOC_1]).toBeNull()
    expect(churn.earned).toBeNull()
    expect(churn.values[LOC_1]).toBeNull() // an explicit key, never omitted
    expect(data.measures.unknown).toHaveLength(1)
  })

  it('a measures read that throws is "not tracked", not a failure', async () => {
    loadPlanMeasures.mockRejectedValue(new Error('boom'))
    setup(admin())
    const res = await get()
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(data.kpis.every((k) => k.earned === null)).toBe(true)
    expect(data.measures.unknown).toContain('measures')
  })

  it('names columns and reads the plan scoped by id', async () => {
    const db = setup(admin())
    await get()
    for (const c of db.calls) expect(c.select ?? '').not.toBe('*')
    const read = db.calls.find((c) => c.table === 'incentive_plans')
    expect(read.filters).toContainEqual({ column: 'id', op: 'eq', value: PLAN_1 })
  })
})

describe('GET /api/incentive-plans/[id] quarters, inputs, debt and base rise', () => {
  const iid = (n) => `00000000-0000-4000-8000-${String(800 + n).padStart(12, '0')}`
  let n = 0
  const input = (kind, period, value, location_id = null) => ({
    id: iid(++n), plan_id: PLAN_1, kind, location_id, period, value, reason: 'Made-up reason', entered_by: ADMIN, entered_at: '2026-12-01T10:00:00Z',
  })
  const yearPlan = { plans: [planRow()] } // from 1 January: Q1 to Q3 closed, Q4 open on 15 December
  const gates = ['2026-Q1', '2026-Q2', '2026-Q3'].map((q) => input('profit_gate', q, { minimum: 100, result: 200 }))

  it('scores each quarter of the year, the open one live, and the bonus so far over the closed ones', async () => {
    setup(admin(), { ...yearPlan, inputs: gates })
    const { data } = await (await get()).json()
    expect(data.quarters.map((q) => [q.key, q.closed])).toEqual([['2026-Q1', true], ['2026-Q2', true], ['2026-Q3', true], ['2026-Q4', false]])
    // churn: 250 * 1 + 250 * 0.5; attendance mean 60 at target: 500. Each closed quarter 875.
    expect(data.quarters.slice(0, 3).map((q) => q.quarter_total)).toEqual([875, 875, 875])
    expect(data.bonus_so_far).toEqual({ amount: 656.25, quarters: 3, of: 4 })
    expect(data.quarter_total).toBeNull() // Q4's gate is not entered yet
    expect(data.quarters[3].profit_gate).toEqual({ passed: null })
    // The open quarter uses the measures already read: one read per closed quarter, one live.
    expect(loadPlanMeasures).toHaveBeenCalledTimes(4)
  })

  it('a failed measures read for a closed quarter leaves its measured KPIs null and still answers 200', async () => {
    loadPlanMeasures.mockImplementation(async (_db, _plan, opts) => {
      if (opts?.quarter === '2026-Q3') throw new Error('boom')
      return measures()
    })
    setup(admin(), { ...yearPlan, inputs: gates })
    const res = await get()
    expect(res.status).toBe(200)
    const { data } = await res.json()
    const q3 = data.quarters.find((q) => q.key === '2026-Q3')
    expect(q3.unknown).toContain('measures')
    expect(q3.kpis.every((k) => k.earned === null)).toBe(true)
    expect(q3.quarter_total).toBeNull()
    expect(data.bonus_so_far).toEqual({ amount: null, quarters: 3, of: 4 })
  })

  it('gives an admin the figures as entered and the holder no profit figures', async () => {
    setup(admin(), { ...yearPlan, inputs: gates })
    const full = (await (await get()).json()).data.inputs.find((r) => r.period === '2026-Q1')
    expect(full.value).toEqual({ minimum: 100, result: 200 })
    expect(full.entered_by).toBe(ADMIN)

    setup(person(), { ...yearPlan, inputs: gates })
    const { data } = await (await get()).json()
    const mine = data.inputs.find((r) => r.period === '2026-Q1')
    expect(mine.value).toEqual({ passed: true })
    expect(mine).not.toHaveProperty('entered_by')
    expect(mine).not.toHaveProperty('reason')
    expect(JSON.stringify(data)).not.toMatch(/"minimum"|"result"/)
  })

  it('gives an admin each quarter\'s event sales and the holder none (INCPLAN.2)', async () => {
    const terms = { ...TERMS, kpis: [TERMS.kpis[0], { key: 'events', weight: 0.5, scope: 'per_studio_half', direction: 'higher_better', target: 20, stretch: 40 }] }
    const extra = { ...yearPlan, inputs: gates, versions: [versionRow({ terms })] }
    setup(admin(), extra)
    const full = (await (await get()).json()).data
    expect(full.quarters.every((q) => Array.isArray(q.events))).toBe(true)
    setup(person(), extra)
    const mine = (await (await get()).json()).data
    expect(mine.quarters.every((q) => !('events' in q))).toBe(true)
  })

  it('gives the holder no event cost (with the margin it gives the sales away)', async () => {
    const cost = { id: '00000000-0000-4000-8000-000000000799', plan_id: PLAN_1, kind: 'event_cost', location_id: LOC_1, period: 'event:00000000-0000-4000-8000-000000000901', value: { cost: 300 }, reason: null, entered_by: ADMIN, entered_at: '2026-11-08T10:00:00Z' }
    setup(admin(), { ...yearPlan, inputs: [...gates, cost] })
    expect((await (await get()).json()).data.inputs.some((r) => r.kind === 'event_cost')).toBe(true)
    setup(person(), { ...yearPlan, inputs: [...gates, cost] })
    const { data } = await (await get()).json()
    expect(data.inputs.some((r) => r.kind === 'event_cost')).toBe(false)
    expect(JSON.stringify(data)).not.toMatch(/"cost"/)
  })

  it('says when the current quarter\'s events could not be read (kpis_unknown), so the page never shows them as awaiting sign-off', async () => {
    const terms = { ...TERMS, kpis: [TERMS.kpis[0], { key: 'events', weight: 0.5, scope: 'per_studio_half', direction: 'higher_better', target: 20, stretch: 40 }] }
    setup(admin(), { ...yearPlan, versions: [versionRow({ terms })], errors: { race_events: { select: { message: 'boom' } } } })
    const { data } = await (await get()).json()
    expect(data.kpis_unknown).toContain('events')
    setup(admin(), { ...yearPlan, versions: [versionRow({ terms })] })
    expect((await (await get()).json()).data.kpis_unknown).not.toContain('events')
  })

  it('an owner of every studio reads the figures as entered', async () => {
    setup(person({ id: OTHER, rolesByLocation: { [LOC_1]: 'owner', [LOC_2]: 'owner' } }), { ...yearPlan, inputs: gates })
    expect((await (await get()).json()).data.inputs[0].value).toHaveProperty('minimum')
  })

  const withRiseAndDebt = (extra = {}) => ({
    ...yearPlan,
    versions: [versionRow({ terms: { ...TERMS, base_rise: { amount: 500, condition: 'Made-up condition' }, debt: { per_milestone: 100, milestones: 3 } } })],
    ...extra,
  })

  it('raises the base from the month after the base rise was delivered, and works out the debt milestones', async () => {
    setup(admin(), withRiseAndDebt({
      inputs: [
        input('base_rise', 'plan', { delivered_on: '2026-11-10' }),
        input('debt_opening', 'plan', { amount: 1000 }),
        input('debt_balance', '2026-11-30', { amount: 850 }),
        input('debt_milestone', 'm1', { accountant_confirmed: true, no_new_borrowing: true, cash_reserve_kept: true }),
      ],
    }))
    const { data } = await (await get()).json()
    expect(data.base_rise).toEqual({ delivered_on: '2026-11-10' })
    expect(data.pay.base).toBe(4500)
    expect(data.debt).toMatchObject({ opening: 1000, reached: [1], confirmed: [1], earned: 100 })
    expect(data.inputs_unreadable).toBe(false)
  })

  it('a withdrawn base rise is not delivered, and a withdrawn milestone is not confirmed', async () => {
    const tick = { accountant_confirmed: true, no_new_borrowing: true, cash_reserve_kept: true }
    setup(admin(), withRiseAndDebt({
      inputs: [
        input('base_rise', 'plan', { delivered_on: '2026-11-10' }),
        input('base_rise', 'plan', { withdrawn: true }),
        input('debt_opening', 'plan', { amount: 1000 }),
        input('debt_balance', '2026-11-30', { amount: 850 }),
        input('debt_milestone', 'm1', tick),
        input('debt_milestone', 'm1', { withdrawn: true }),
      ],
    }))
    const { data } = await (await get()).json()
    expect(data.base_rise).toBeNull()
    expect(data.pay.base).toBe(4000)
    expect(data.debt).toMatchObject({ reached: [1], confirmed: [], earned: 0 })
  })

  it('no base rise entered: the terms\' base; no debt in the terms: debt is null', async () => {
    setup(admin(), yearPlan)
    const { data } = await (await get()).json()
    expect(data.base_rise).toBeNull()
    expect(data.pay.base).toBe(4000)
    expect(data.debt).toBeNull()
  })

  it('inputs that cannot be read are said to be unreadable: the base and pay are unknown, never the old base', async () => {
    setup(admin(), withRiseAndDebt({ errors: { incentive_inputs: { select: { message: 'boom' } } } }))
    const res = await get()
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(data.inputs_unreadable).toBe(true)
    expect(data.inputs).toBeNull()
    expect(data.base_rise).toBeNull()
    expect(data.pay.base).toBeNull()
    expect(data.pay.total).toBeNull()
    expect(data.debt).toMatchObject({ unreadable: true, earned: null })
    expect(data.bonus_so_far.amount).toBeNull()
    expect(data.quarters.every((q) => q.quarter_total === null && q.unknown.includes('inputs'))).toBe(true)
  })
})

describe('GET /api/incentive-plans/[id] for a plan with no open quarter', () => {
  it('a plan that starts next year still shows its KPIs on the live figures', async () => {
    setup(admin(), { plans: [planRow({ starts_on: '2027-01-01' })], versions: [versionRow({ effective_from: '2027-01-01' })] })
    const { data } = await (await get()).json()
    expect(data.quarters).toEqual([])
    expect(data.kpis.map((k) => k.key)).toEqual(['churn', 'attendance'])
    expect(data.bonus_so_far).toEqual({ amount: null, quarters: 0, of: 0 })
  })

  it('a plan that ended in an earlier quarter leads with its last quarter', async () => {
    setup(admin(), { plans: [planRow({ ends_on: '2026-08-31', status: 'ended' })] })
    const { data } = await (await get()).json()
    expect(data.quarters.map((q) => q.key)).toEqual(['2026-Q1', '2026-Q2', '2026-Q3'])
    expect(data.kpis.find((k) => k.key === 'churn').earned).toBe(375)
  })
})

describe('GET /api/incentive-plans/[id] across the turn of the year', () => {
  const gate = (period, n) => ({
    id: `00000000-0000-4000-8000-0000000009${String(n).padStart(2, '0')}`, plan_id: PLAN_1, kind: 'profit_gate', location_id: null, period,
    value: { minimum: 100, result: 200 }, reason: null, entered_by: ADMIN, entered_at: '2026-12-01T10:00:00Z',
  })
  const fullYear = ['2026-Q1', '2026-Q2', '2026-Q3', '2026-Q4'].map((q, i) => gate(q, i + 1))

  it('in January, still shows last year\'s four quarters and the year\'s bonus', async () => {
    vi.setSystemTime(new Date('2027-01-10T10:00:00Z'))
    setup(admin(), { plans: [planRow()], inputs: fullYear })
    const { data } = await (await get()).json()
    expect(data.year).toBe(2027)
    expect(data.quarters.map((q) => [q.key, q.closed])).toEqual([['2027-Q1', false]])
    expect(data.bonus_so_far).toEqual({ amount: null, quarters: 0, of: 4 })
    expect(data.previous_year.year).toBe(2026)
    expect(data.previous_year.quarters.map((q) => [q.key, q.closed, q.quarter_total])).toEqual([
      ['2026-Q1', true, 875], ['2026-Q2', true, 875], ['2026-Q3', true, 875], ['2026-Q4', true, 875],
    ])
    expect(data.previous_year.year_bonus).toBe(875)
    expect(data.previous_year.bonus_so_far).toEqual({ amount: 875, quarters: 4, of: 4 })
  })

  it('a plan that ended in an earlier year shows its own year and no quarter after its last day', async () => {
    vi.setSystemTime(new Date('2027-01-10T10:00:00Z'))
    setup(admin(), { plans: [planRow({ ends_on: '2026-08-31', status: 'ended' })], inputs: fullYear })
    const { data } = await (await get()).json()
    expect(data.year).toBe(2026)
    expect(data.quarters.map((q) => q.key)).toEqual(['2026-Q1', '2026-Q2', '2026-Q3'])
    expect(data.quarters.every((q) => q.closed)).toBe(true)
    // INCPLAN.3 — the plan's own quarters of 2026 are Q1 to Q3: its year bonus is their mean.
    expect(data.year_bonus).toBe(875)
    expect(data.previous_year).toBeNull()
    expect(data.bonus_so_far).toEqual({ amount: 875, quarters: 3, of: 3 })
    expect(data.kpis.find((k) => k.key === 'churn').earned).toBe(375) // Q3's, never 2027-Q1's
    expect(loadPlanMeasures.mock.calls.filter(([, , o]) => o?.quarter).map(([, , o]) => o.quarter).sort())
      .toEqual(['2026-Q1', '2026-Q2', '2026-Q3'])
  })
})

describe('GET /api/incentive-plans/[id] locked months and quarters (INCPLAN.3)', () => {
  const rowId = (n) => `00000000-0000-4000-8000-${String(1000 + n).padStart(12, '0')}`
  const storedPay = { lines: [{ kind: 'base', label: 'Base', amount: 4000 }, { kind: 'tier', label: 'Tier 2 supplement', amount: 400 }], total: 4400 }
  const lockedMonth = (month, tier, pay, n) => ({
    id: rowId(n), plan_id: PLAN_1, month, status: 'locked', tier, figures: { tierReached: tier }, pay, locked_at: '2027-02-02T10:00:00Z',
  })
  const lockedQuarter = (quarter, total, n, figures = {}) => ({
    id: rowId(100 + n), plan_id: PLAN_1, quarter, status: 'locked', total, locked_at: '2027-04-02T10:00:00Z',
    figures: {
      key: quarter, terms_from: '2026-01-01', quarter_total: total, profit_gate: { passed: true },
      kpis: [{ key: 'churn', scope: 'per_studio_half', weight: 0.5, values: { [LOC_1]: 3, [LOC_2]: 5 }, level: { [LOC_1]: 'target', [LOC_2]: 'threshold' }, earned: 375, left_out: false }],
      ...figures,
    },
  })
  const gate = (period, n) => ({
    id: rowId(200 + n), plan_id: PLAN_1, kind: 'profit_gate', location_id: null, period,
    value: { minimum: 100, result: 200 }, reason: null, entered_by: ADMIN, entered_at: '2026-12-01T10:00:00Z',
  })
  const quarterReads = () => loadPlanMeasures.mock.calls.map(([, , o]) => o?.quarter).filter(Boolean).sort()

  it('a locked January shows its stored tier and pay though the live month end reads otherwise', async () => {
    vi.setSystemTime(new Date('2027-02-15T10:00:00Z'))
    loadPlanMeasures.mockResolvedValue(measures({ month: '2027-02-01' }))
    const plans = [planRow({ starts_on: '2027-01-01' })]
    const versions = [versionRow({ effective_from: '2027-01-01' })]
    // Live: nobody qualifies at January's end, so January would read tier 0 and February pay the base.
    setup(admin(), { plans, versions })
    const live = (await (await get()).json()).data
    expect(live.months.map((m) => [m.month, m.status, m.tier, m.pay?.total])).toEqual([
      ['2027-01-01', 'provisional', 0, 4000], ['2027-02-01', 'provisional', 2, 4000],
    ])
    vi.clearAllMocks()
    loadPlanMeasures.mockResolvedValue(measures({ month: '2027-02-01' }))
    memberCountsOn.mockResolvedValue({ ok: true, active: 0, behind: 0, qualifying: 0 })
    setup(admin(), { plans, versions, results: [lockedMonth('2027-01-01', 2, storedPay, 1)] })
    const { data } = await (await get()).json()
    expect(data.months[0]).toEqual({ month: '2027-01-01', status: 'locked', tier: 2, paid_tier: null, pay: storedPay })
    // February is paid the tier January locked at: base 4000 + tier 2's 400.
    expect(data.months[1]).toMatchObject({ month: '2027-02-01', status: 'provisional', pay: { total: 4400 } })
    expect(memberCountsOn).not.toHaveBeenCalled()
  })

  it('a reopened February reads its corrected entered count, not its stale stored tier; March is paid on it', async () => {
    vi.setSystemTime(new Date('2027-03-15T10:00:00Z'))
    loadPlanMeasures.mockResolvedValue(measures({ month: '2027-03-01' }))
    // The member record cannot give February's count, so the entered month figure stands in.
    memberCountsOn.mockResolvedValue({ ok: false })
    const figure = (n, loc, value) => ({
      id: rowId(400 + n), plan_id: PLAN_1, kind: 'month_figure', location_id: loc, period: '2027-02',
      value: { measure: 'qualifying', value }, reason: 'Recounted', entered_by: ADMIN, entered_at: '2027-03-05T10:00:00Z',
    })
    const reopenedFeb = { ...lockedMonth('2027-02-01', 0, storedPay, 2), status: 'provisional' }
    setup(admin(), {
      plans: [planRow({ starts_on: '2027-01-01' })],
      versions: [versionRow({ effective_from: '2027-01-01' })],
      results: [lockedMonth('2027-01-01', 0, storedPay, 1), reopenedFeb],
      inputs: [figure(1, LOC_1, 160), figure(2, LOC_2, 130)],
    })
    const { data } = await (await get()).json()
    expect(data.months.find((m) => m.month === '2027-02-01')).toMatchObject({ status: 'provisional', tier: 2 })
    expect(data.paid_tier).toBe(2)
    expect(data.pay.total).toBe(4400)
  })

  it('each month names the tier it is paid at: a locked one its stored paidTier, a provisional one the paid tier its pay used', async () => {
    vi.setSystemTime(new Date('2027-03-15T10:00:00Z'))
    loadPlanMeasures.mockResolvedValue(measures({ month: '2027-03-01' }))
    const jan = { ...lockedMonth('2027-01-01', 2, storedPay, 1), figures: { tierReached: 2, paidTier: 0 } }
    setup(admin(), {
      plans: [planRow({ starts_on: '2027-01-01' })],
      versions: [versionRow({ effective_from: '2027-01-01' })],
      results: [jan],
    })
    const { data } = await (await get()).json()
    // January reached tier 2 and was paid at tier 0 (as its lock stored it); February is paid at
    // tier 2 (January's end) though its own end reached tier 0; March keeps tier 2 (a drop is not
    // paid at once) while its live figures reach tier 2. The paid tier always matches the pay.
    expect(data.months.map((m) => [m.month, m.tier, m.paid_tier, m.pay?.total])).toEqual([
      ['2027-01-01', 2, 0, 4400], ['2027-02-01', 0, 2, 4400], ['2027-03-01', 2, 2, 4400],
    ])
    expect(data.paid_tier).toBe(2)
  })

  it('in January, while last year is still shown, pay due lists last year\'s months too', async () => {
    vi.setSystemTime(new Date('2027-01-10T10:00:00Z'))
    loadPlanMeasures.mockResolvedValue(measures({ month: '2027-01-01' }))
    setup(admin(), { plans: [planRow({ starts_on: '2026-10-01' })], versions: [versionRow({ effective_from: '2026-10-01' })] })
    const { data } = await (await get()).json()
    expect(data.previous_year?.year).toBe(2026)
    expect(data.months.map((m) => m.month)).toEqual(['2026-10-01', '2026-11-01', '2026-12-01', '2027-01-01'])
  })

  it('a provisional month whose figures could not be read has no pay, never 0', async () => {
    vi.setSystemTime(new Date('2027-02-15T10:00:00Z'))
    loadPlanMeasures.mockResolvedValue(measures({ month: '2027-02-01' }))
    setup(admin(), {
      plans: [planRow({ starts_on: '2027-01-01' })],
      versions: [versionRow({ effective_from: '2027-01-01', terms: { ...TERMS, base_rise: { amount: 500, condition: 'Made-up condition' } } })],
      errors: { incentive_inputs: { select: { message: 'boom' } } },
    })
    const { data } = await (await get()).json()
    expect(data.months.map((m) => m.pay)).toEqual([null, null])
    expect(data.pay.total).toBeNull()
  })

  it('reads a locked Q1 from its row and never re-reads its measures', async () => {
    setup(admin(), {
      plans: [planRow()],
      inputs: [gate('2026-Q2', 1), gate('2026-Q3', 2)],
      quarterResults: [lockedQuarter('2026-Q1', 900, 1)],
    })
    const { data } = await (await get()).json()
    expect(data.quarters.map((q) => [q.key, q.status, q.quarter_total])).toEqual([
      ['2026-Q1', 'locked', 900], ['2026-Q2', 'provisional', 875], ['2026-Q3', 'provisional', 875], ['2026-Q4', 'provisional', null],
    ])
    expect(quarterReads()).toEqual(['2026-Q2', '2026-Q3'])
    expect(data.bonus_so_far).toEqual({ amount: 662.5, quarters: 3, of: 4 })
    expect(data.year_bonus_due).toBeNull()
  })

  it('a locked quarter gives nobody a figure it did not store as a pass or a level', async () => {
    const extra = { profit_gate: { passed: true, minimum: 100, result: 200 }, events: [{ sales: 500, cost: 300 }] }
    for (const user of [admin(), person()]) {
      setup(user, { plans: [planRow()], quarterResults: [lockedQuarter('2026-Q1', 900, 1, extra)] })
      const { data } = await (await get()).json()
      expect(data.quarters[0].profit_gate).toEqual({ passed: true })
      expect(JSON.stringify(data.quarters)).not.toMatch(/"minimum"|"result"|"sales"|"cost"/)
    }
  })

  it('quarter results that cannot be read leave the closed quarters unknown, not re-scored, and still answer 200', async () => {
    setup(admin(), { plans: [planRow()], inputs: [gate('2026-Q1', 1)], errors: { incentive_quarter_results: { select: { message: 'boom' } } } })
    const res = await get()
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(data.quarter_results_unreadable).toBe(true)
    expect(data.quarters.slice(0, 3).map((q) => [q.status, q.quarter_total])).toEqual([[null, null], [null, null], [null, null]])
    expect(data.bonus_so_far.amount).toBeNull()
    expect(quarterReads()).toEqual([])
  })

  it('in May, shows last year\'s four locked quarters and its bonus due until this year\'s Q1 is locked', async () => {
    vi.setSystemTime(new Date('2027-05-10T10:00:00Z'))
    loadPlanMeasures.mockResolvedValue(measures({ month: '2027-05-01' }))
    const lastYear = ['2026-Q1', '2026-Q2', '2026-Q3', '2026-Q4'].map((q, i) => lockedQuarter(q, 800, i + 1))
    setup(person(), { plans: [planRow()], quarterResults: lastYear })
    const { data } = await (await get()).json()
    expect(data.year).toBe(2027)
    expect(data.previous_year.year).toBe(2026)
    expect(data.previous_year.quarters.map((q) => [q.key, q.status, q.quarter_total])).toEqual([
      ['2026-Q1', 'locked', 800], ['2026-Q2', 'locked', 800], ['2026-Q3', 'locked', 800], ['2026-Q4', 'locked', 800],
    ])
    expect(data.year_bonus_due).toEqual({ year: 2026, amount: 800 })
    expect(quarterReads().some((q) => q.startsWith('2026'))).toBe(false)
    // Last year is still shown, so pay due lists its months too, then this year's so far.
    expect(data.months.map((m) => m.month)).toEqual([
      ...['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'].map((mm) => `2026-${mm}-01`),
      '2027-01-01', '2027-02-01', '2027-03-01', '2027-04-01', '2027-05-01',
    ])

    setup(person(), { plans: [planRow()], quarterResults: [...lastYear, lockedQuarter('2027-Q1', 700, 5)] })
    const after = (await (await get()).json()).data
    expect(after.previous_year).toBeNull()
    expect(after.months.map((m) => m.month)).toEqual(['2027-01-01', '2027-02-01', '2027-03-01', '2027-04-01', '2027-05-01'])
    expect(after.quarters[0]).toMatchObject({ key: '2027-Q1', status: 'locked', quarter_total: 700 })
  })

  it('after March, last year comes from its stored rows only: an unlocked quarter is provisional, with no total and no read', async () => {
    vi.setSystemTime(new Date('2027-05-10T10:00:00Z'))
    loadPlanMeasures.mockResolvedValue(measures({ month: '2027-05-01' }))
    setup(admin(), { plans: [planRow()], quarterResults: [lockedQuarter('2026-Q1', 800, 1)] })
    const { data } = await (await get()).json()
    expect(data.previous_year.quarters.map((q) => [q.key, q.status, q.quarter_total])).toEqual([
      ['2026-Q1', 'locked', 800], ['2026-Q2', 'provisional', null], ['2026-Q3', 'provisional', null], ['2026-Q4', 'provisional', null],
    ])
    expect(quarterReads().some((q) => q.startsWith('2026'))).toBe(false)
    expect(data.year_bonus_due).toBeNull()
  })

  it('a holder viewing last year\'s unscored (stored-only) quarters gets no events and no profit figures', async () => {
    vi.setSystemTime(new Date('2027-05-10T10:00:00Z'))
    loadPlanMeasures.mockResolvedValue(measures({ month: '2027-05-01' }))
    const events = { key: 'events', weight: 0.2, scope: 'per_studio_half', direction: 'higher_better', threshold: 10, target: 20, stretch: 30 }
    const terms = { ...TERMS, kpis: [{ ...TERMS.kpis[0], weight: 0.4 }, { ...TERMS.kpis[1], weight: 0.4 }, events] }
    setup(person(), {
      plans: [planRow()],
      versions: [versionRow({ terms })],
      quarterResults: [lockedQuarter('2026-Q1', 800, 1)],
      inputs: [gate('2026-Q2', 1), gate('2026-Q3', 2), gate('2026-Q4', 3)],
    })
    const { data } = await (await get()).json()
    const unscored = data.previous_year.quarters.filter((q) => q.status === 'provisional')
    expect(unscored.map((q) => q.key)).toEqual(['2026-Q2', '2026-Q3', '2026-Q4'])
    for (const q of data.previous_year.quarters) expect(q).not.toHaveProperty('events')
    expect(JSON.stringify(data.previous_year)).not.toMatch(/"minimum"|"result"|"sales"|"cost"/)
  })

  it('after March, an unlocked quarter of last year keeps its terms\' KPIs (no values) for its forms, with no measures read', async () => {
    vi.setSystemTime(new Date('2027-05-10T10:00:00Z'))
    loadPlanMeasures.mockResolvedValue(measures({ month: '2027-05-01' }))
    const clean = { key: 'cleanliness', weight: 0.2, scope: 'combined', direction: 'higher_better', threshold: 70, target: 80, stretch: 90 }
    const terms = { ...TERMS, kpis: [{ ...TERMS.kpis[0], weight: 0.4 }, { ...TERMS.kpis[1], weight: 0.4 }, clean] }
    setup(admin(), { plans: [planRow()], versions: [versionRow({ terms })], quarterResults: ['2026-Q1', '2026-Q2', '2026-Q3'].map((q, i) => lockedQuarter(q, 800, i + 1)) })
    const { data } = await (await get()).json()
    const q4 = data.previous_year.quarters.find((q) => q.key === '2026-Q4')
    expect(q4).toMatchObject({ status: 'provisional', quarter_total: null, terms_from: '2026-01-01' })
    expect(q4.kpis.map((k) => [k.key, k.scope, k.values, k.level])).toEqual([
      ['churn', 'per_studio_half', null, null], ['attendance', 'combined', null, null], ['cleanliness', 'combined', null, null],
    ])
    expect(quarterReads().some((q) => q.startsWith('2026'))).toBe(false)
  })

  it('a locked month\'s stored pay reaches the page field by field', async () => {
    vi.setSystemTime(new Date('2027-02-15T10:00:00Z'))
    loadPlanMeasures.mockResolvedValue(measures({ month: '2027-02-01' }))
    const odd = { lines: [{ kind: 'base', label: 'Base', amount: 4000, note: 'x' }], total: 4000, extra: 'x' }
    setup(admin(), {
      plans: [planRow({ starts_on: '2027-01-01' })],
      versions: [versionRow({ effective_from: '2027-01-01' })],
      results: [lockedMonth('2027-01-01', 0, odd, 1)],
    })
    const { data } = await (await get()).json()
    expect(data.months[0].pay).toEqual({ lines: [{ kind: 'base', label: 'Base', amount: 4000 }], total: 4000 })
  })

  const debtTerms = (milestones) => ({ ...TERMS, debt: { per_milestone: 100, milestones } })
  const milestone = (n, entered_at) => ({
    id: rowId(300 + n), plan_id: PLAN_1, kind: 'debt_milestone', location_id: null, period: `m${n}`,
    value: { accountant_confirmed: true, no_new_borrowing: true, cash_reserve_kept: true }, reason: null, entered_by: ADMIN, entered_at,
  })

  it('a milestone due this month is in the page\'s pay and this month\'s pay due, as one figure', async () => {
    vi.setSystemTime(new Date('2027-02-15T10:00:00Z'))
    loadPlanMeasures.mockResolvedValue(measures({ month: '2027-02-01' }))
    setup(admin(), {
      plans: [planRow({ starts_on: '2027-01-01' })],
      versions: [versionRow({ effective_from: '2027-01-01', terms: debtTerms(3) })],
      inputs: [milestone(1, '2027-01-20T10:00:00Z')],
    })
    const { data } = await (await get()).json()
    const feb = data.months.find((m) => m.month === '2027-02-01')
    expect(feb.pay.lines.map((l) => l.kind)).toEqual(['base', 'tier', 'milestone'])
    expect(feb.pay.total).toBe(4100)
    expect(data.pay).toMatchObject({ base: 4000, supplement: 0, total: 4100, lines: feb.pay.lines })
  })

  it('pays a month\'s milestone on the terms in force at that month\'s end, not today\'s', async () => {
    vi.setSystemTime(new Date('2027-03-15T10:00:00Z'))
    loadPlanMeasures.mockResolvedValue(measures({ month: '2027-03-01' }))
    setup(admin(), {
      plans: [planRow({ starts_on: '2027-01-01' })],
      versions: [
        versionRow({ effective_from: '2027-01-01', terms: debtTerms(3) }),
        versionRow({ id: '00000000-0000-4000-8000-000000000302', effective_from: '2027-03-01', terms: debtTerms(1) }),
      ],
      inputs: [milestone(2, '2027-01-20T10:00:00Z')],
    })
    const { data } = await (await get()).json()
    const feb = data.months.find((m) => m.month === '2027-02-01')
    expect(feb.pay.lines.some((l) => l.kind === 'milestone')).toBe(true)
    expect(feb.pay.total).toBe(4100)
  })

  it('a closed quarter whose three months are locked takes its churn from them, not live', async () => {
    const monthFigs = (cancellations) => ({
      tierReached: 0,
      figures: Object.fromEntries([LOC_1, LOC_2].map((loc) => [loc, {
        churnPct: cancellations, cancellations, startActive: 100, arrearsPct: 0, behind: 0, active: 100, entered: [], notApplicable: [],
      }])),
    })
    const results = ['2026-01-01', '2026-02-01', '2026-03-01'].map((month, i) => ({
      ...lockedMonth(month, 0, storedPay, 10 + i), figures: monthFigs(1),
    }))
    setup(admin(), { plans: [planRow()], results, inputs: [gate('2026-Q1', 1)] })
    const { data } = await (await get()).json()
    const churn = data.quarters[0].kpis.find((k) => k.key === 'churn')
    expect(churn.values).toEqual({ [LOC_1]: 1, [LOC_2]: 1 }) // live would be 3 and 5
    expect(data.quarters[0].status).toBe('provisional')
  })
})
