import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/auth', async () => {
  const actual = await vi.importActual('@/lib/auth')
  return { ...actual, getCurrentUser: vi.fn() }
})
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))

import { GET, POST } from './route'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { resetLocationZoneCache } from '@/lib/location-time'
import { createFakeDb } from '../../../../../../tests/helpers/fake-db.js'
import {
  ORG_B, LOC_1, LOC_2, LOC_X, ME, OTHER, PLAN_1, PLAN_2, PLAN_B, admin, person, planRow, versionRow, jsonReq, ctx,
} from '../../../../../../tests/helpers/incentive-routes.js'

const PLAN_3 = '00000000-0000-4000-8000-000000000204'
const EVENT_1 = '00000000-0000-4000-8000-000000000901'
const EVENT_HOSTED = '00000000-0000-4000-8000-000000000902'
const HOST = '00000000-0000-4000-8000-000000000903'

const TERMS = {
  base: 4000,
  base_rise: { amount: 200, condition: 'Example condition' },
  tiers: [{ tier: 1, supplement: 200, thresholds: { [LOC_1]: 100, [LOC_2]: 80 } }],
  kpi_max: 1000,
  kpis: [
    { key: 'coaching', weight: 0.2, scope: 'combined', direction: 'pass_fail' },
    { key: 'cleanliness', weight: 0.2, scope: 'per_studio_half', direction: 'higher_better', threshold: 60, target: 80, stretch: 90 },
    { key: 'communication', weight: 0.2, scope: 'per_studio_half', direction: 'pass_fail' },
    { key: 'cost_control', weight: 0.2, scope: 'combined', direction: 'higher_better', threshold: 80, target: 90, stretch: 100 },
    { key: 'events', weight: 0.2, scope: 'per_studio_half', direction: 'higher_better', threshold: 10, target: 20, stretch: 30 },
  ],
  debt: { per_milestone: 500, milestones: 5 },
}
const termsFor = (locs, over = {}) => ({
  ...TERMS,
  tiers: [{ tier: 1, supplement: 200, thresholds: Object.fromEntries(locs.map((l) => [l, 100])) }],
  ...over,
})
const version = (planId, terms = TERMS, n = 1) => versionRow({ id: `00000000-0000-4000-8000-00000000030${n}`, plan_id: planId, terms })

function setup(user, { plans = [planRow()], versions = [version(PLAN_1)], inputs = [], results = [], quarters = [], events = [], errors } = {}) {
  const db = createFakeDb({
    tables: {
      incentive_plans: plans,
      incentive_plan_versions: versions,
      incentive_inputs: inputs,
      incentive_month_results: results,
      incentive_quarter_results: quarters,
      race_events: events,
      locations: [{ id: LOC_1, timezone: 'UTC' }, { id: LOC_2, timezone: 'UTC' }],
    },
    errors,
  })
  createServerClient.mockReturnValue(db)
  getCurrentUser.mockResolvedValue(user)
  return db
}
const post = (b, id = PLAN_1) => POST(jsonReq(`/api/incentive-plans/${id}/inputs`, b), ctx(id))
const get = (id = PLAN_1) => GET(new Request(`http://x/api/incentive-plans/${id}/inputs`), ctx(id))
const inserts = (db) => db.calls.filter((c) => c.table === 'incentive_inputs' && c.op === 'insert')
const CLEAN = { kind: 'cleanliness', location_id: LOC_1, period: '2026-11', value: { score: 80 } }

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T10:00:00Z') })
})
afterEach(() => vi.useRealTimers())

describe('POST /api/incentive-plans/[id]/inputs', () => {
  it('stores an input for an organisation admin', async () => {
    const db = setup(admin())
    const res = await post(CLEAN)
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data).toHaveLength(1)
    expect(db.tables.incentive_inputs).toHaveLength(1)
    expect(db.tables.incentive_inputs[0]).toMatchObject({ plan_id: PLAN_1, kind: 'cleanliness', location_id: LOC_1, period: '2026-11' })
    expect(db.tables.incentive_inputs[0].entered_by).toBe(admin().id)
  })

  it('404 for an owner of both studios who is not an organisation admin', async () => {
    const db = setup(person({ rolesByLocation: { [LOC_1]: 'owner', [LOC_2]: 'owner' } }))
    expect((await post(CLEAN)).status).toBe(404)
    expect(db.tables.incentive_inputs).toHaveLength(0)
  })

  it('404 for an admin of another organisation', async () => {
    setup(admin({ orgAdminOrgIds: [ORG_B] }))
    expect((await post(CLEAN)).status).toBe(404)
  })

  it('409 for an ended plan, for a period after its last day or a plan-wide figure', async () => {
    const db = setup(admin(), { plans: [planRow({ status: 'ended', ends_on: '2026-10-31' })] })
    const res = await post(CLEAN)
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('That plan has ended')
    expect((await post({ kind: 'base_rise', period: 'plan', value: { delivered_on: '2026-10-15' } })).status).toBe(409)
    expect((await post({ kind: 'debt_balance', period: '2026-10-15', value: { amount: 1000 } })).status).toBe(409)
    expect(db.tables.incentive_inputs).toHaveLength(0)
    // Marked ended with no last day: nothing.
    setup(admin(), { plans: [planRow({ status: 'ended', ends_on: null })] })
    expect((await post({ ...CLEAN, period: '2026-10' })).status).toBe(409)
  })

  describe('a plan that ended on 31 December, on 5 January', () => {
    beforeEach(() => vi.setSystemTime(new Date('2027-01-05T10:00:00Z')))
    const ENDED = [
      ['lapsed (status still active)', { ends_on: '2026-12-31' }],
      ['marked ended', { status: 'ended', ends_on: '2026-12-31' }],
    ]
    for (const [name, over] of ENDED) {
      it(`${name}: takes December's cleanliness and Q4's coaching, refuses January`, async () => {
        const db = setup(admin(), { plans: [planRow(over)] })
        expect((await post({ ...CLEAN, period: '2026-12' })).status).toBe(201)
        expect((await post({ kind: 'coaching', period: '2026-Q4', value: { passed: true } })).status).toBe(201)
        expect((await post({ kind: 'profit_gate', period: '2026-Q4', value: { minimum: 100, result: 200 } })).status).toBe(201)
        const jan = await post({ kind: 'coaching', period: '2027-Q1', value: { passed: true } })
        expect(jan.status).toBe(409)
        expect((await post({ ...CLEAN, period: '2027-01' })).status).toBe(409)
        expect(db.tables.incentive_inputs.map((r) => r.period)).toEqual(['2026-12', '2026-Q4', '2026-Q4'])
      })
    }

    it('a shared figure goes to an ended plan whose span holds the period, never one that ended before it', async () => {
      const db = setup(admin(), {
        plans: [
          planRow(),
          planRow({ id: PLAN_2, profile_id: OTHER, status: 'ended', ends_on: '2026-12-31' }),
          planRow({ id: PLAN_3, profile_id: '00000000-0000-4000-8000-000000000105', status: 'ended', ends_on: '2026-09-30' }),
        ],
        versions: [version(PLAN_1), version(PLAN_2, TERMS, 2), version(PLAN_3, TERMS, 3)],
      })
      expect((await post({ ...CLEAN, period: '2026-12' })).status).toBe(201)
      expect(db.tables.incentive_inputs.map((r) => r.plan_id).sort()).toEqual([PLAN_1, PLAN_2].sort())
      // Posted on the ended plan itself, it reaches the live one too.
      expect((await post({ kind: 'profit_gate', period: '2026-Q4', value: { minimum: 100, result: 200 } }, PLAN_2)).status).toBe(201)
      expect(db.tables.incentive_inputs.filter((r) => r.kind === 'profit_gate').map((r) => r.plan_id).sort()).toEqual([PLAN_1, PLAN_2].sort())
    })
  })

  it('judges a figure by the terms in force on its quarter\'s first day, not its last', async () => {
    // From 1 May cleanliness is combined and coaching gone; Q2 still runs on April's terms.
    const may = { ...TERMS, kpis: TERMS.kpis.filter((k) => k.key !== 'coaching').map((k) => (k.key === 'cleanliness' ? { ...k, scope: 'combined' } : k)) }
    const versions = [version(PLAN_1), versionRow({ id: '00000000-0000-4000-8000-000000000309', plan_id: PLAN_1, effective_from: '2026-05-01', terms: may })]
    setup(admin(), { versions })
    // Per studio, as Q2's terms say; studio-less is refused.
    expect((await post({ ...CLEAN, period: '2026-05' })).status).toBe(201)
    expect((await post({ kind: 'cleanliness', period: '2026-05', value: { score: 80 } })).status).toBe(400)
    expect((await post({ kind: 'coaching', period: '2026-Q2', value: { passed: true } })).status).toBe(201)
    // Q3 runs on May's terms: no coaching, combined cleanliness.
    expect((await post({ kind: 'coaching', period: '2026-Q3', value: { passed: true } })).status).toBe(422)
    expect((await post({ kind: 'cleanliness', period: '2026-08', value: { score: 80 } })).status).toBe(201)
  })

  it('takes a loss as the profit result, and the gate is then missed', async () => {
    const db = setup(admin())
    expect((await post({ kind: 'profit_gate', period: '2026-Q3', value: { minimum: 0, result: -1000 } })).status).toBe(201)
    expect(db.tables.incentive_inputs[0].value).toEqual({ minimum: 0, result: -1000 })
    expect((await post({ kind: 'profit_gate', period: '2026-Q2', value: { minimum: -1, result: 0 } })).status).toBe(400)
  })

  it('422 for a month that has not ended yet', async () => {
    const db = setup(admin())
    const res = await post({ ...CLEAN, period: '2026-12' })
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('That period has not ended yet')
    expect(db.tables.incentive_inputs).toHaveLength(0)
  })

  it('422 for a quarter that has not ended yet', async () => {
    setup(admin())
    expect((await post({ kind: 'coaching', period: '2026-Q4', value: { passed: true } })).status).toBe(422)
    expect((await post({ kind: 'coaching', period: '2026-Q3', value: { passed: true } })).status).toBe(201)
  })

  it('422 for a locked month', async () => {
    const db = setup(admin(), {
      results: [{ id: '00000000-0000-4000-8000-000000000601', plan_id: PLAN_1, month: '2026-11-01', status: 'locked', tier: 1, figures: {} }],
    })
    expect((await post(CLEAN)).status).toBe(422)
    expect(db.tables.incentive_inputs).toHaveLength(0)
    expect((await post({ ...CLEAN, period: '2026-10' })).status).toBe(201)
  })

  it('422 for a KPI the plan does not score', async () => {
    const terms = { ...TERMS, kpis: [{ key: 'churn', weight: 1, scope: 'combined', direction: 'lower_better', target: 4 }] }
    setup(admin(), { versions: [version(PLAN_1, terms)] })
    const res = await post(CLEAN)
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('This plan does not score that')
  })

  it('a second entry needs a reason; with one, both rows remain', async () => {
    const db = setup(admin())
    expect((await post(CLEAN)).status).toBe(201)
    const again = await post({ ...CLEAN, value: { score: 85 } })
    expect(again.status).toBe(422)
    expect((await again.json()).error).toBe('Say why the figure changed')
    expect(db.tables.incentive_inputs).toHaveLength(1)
    expect(inserts(db)).toHaveLength(1)
    expect((await post({ ...CLEAN, value: { score: 85 }, reason: 'Recounted' })).status).toBe(201)
    expect(db.tables.incentive_inputs).toHaveLength(2)
    expect(db.tables.incentive_inputs.map((r) => r.value.score)).toEqual([80, 85])
  })

  it('shares cleanliness with every active plan of the organisation that scores it at that studio, in one insert', async () => {
    const plans = [
      planRow(),
      planRow({ id: PLAN_2, profile_id: OTHER, location_ids: [LOC_1] }),
      // Another organisation, even naming the same studio: gets nothing.
      planRow({ id: PLAN_B, organization_id: ORG_B, profile_id: '00000000-0000-4000-8000-000000000104', location_ids: [LOC_1] }),
      // Same organisation, does not cover that studio: gets nothing.
      planRow({ id: PLAN_3, profile_id: '00000000-0000-4000-8000-000000000105', location_ids: [LOC_2] }),
    ]
    const versions = [
      version(PLAN_1),
      version(PLAN_2, termsFor([LOC_1]), 2),
      version(PLAN_B, termsFor([LOC_1]), 3),
      version(PLAN_3, termsFor([LOC_2]), 4),
    ]
    const db = setup(admin(), { plans, versions })
    const res = await post(CLEAN)
    expect(res.status).toBe(201)
    expect(inserts(db)).toHaveLength(1)
    expect(db.tables.incentive_inputs.map((r) => r.plan_id).sort()).toEqual([PLAN_1, PLAN_2].sort())
    expect(db.tables.incentive_inputs.every((r) => r.location_id === LOC_1 && r.period === '2026-11')).toBe(true)
  })

  it('does not share cleanliness with a plan whose terms do not score it', async () => {
    const noClean = termsFor([LOC_1], { kpis: TERMS.kpis.filter((k) => k.key !== 'cleanliness').map((k, i) => ({ ...k, weight: i === 0 ? 0.4 : 0.2 })) })
    const db = setup(admin(), {
      plans: [planRow(), planRow({ id: PLAN_2, profile_id: OTHER, location_ids: [LOC_1] })],
      versions: [version(PLAN_1), version(PLAN_2, noClean, 2)],
    })
    expect((await post(CLEAN)).status).toBe(201)
    expect(db.tables.incentive_inputs.map((r) => r.plan_id)).toEqual([PLAN_1])
  })

  it('shares the profit gate with every active plan of the organisation', async () => {
    const db = setup(admin(), {
      plans: [
        planRow(),
        planRow({ id: PLAN_2, profile_id: OTHER, location_ids: [LOC_2] }),
        // Ended before Q3 began: gets nothing.
        planRow({ id: PLAN_3, profile_id: '00000000-0000-4000-8000-000000000105', status: 'ended', ends_on: '2026-06-30' }),
        planRow({ id: PLAN_B, organization_id: ORG_B, profile_id: '00000000-0000-4000-8000-000000000104' }),
      ],
      versions: [version(PLAN_1), version(PLAN_2, termsFor([LOC_2]), 2), version(PLAN_3, TERMS, 3), version(PLAN_B, TERMS, 4)],
    })
    expect((await post({ kind: 'profit_gate', period: '2026-Q3', value: { minimum: 1000, result: 2000 } })).status).toBe(201)
    expect(inserts(db)).toHaveLength(1)
    expect(db.tables.incentive_inputs.map((r) => r.plan_id).sort()).toEqual([PLAN_1, PLAN_2].sort())
  })

  it('400 for a studio on a combined KPI, and for none on a per-studio KPI', async () => {
    setup(admin())
    expect((await post({ kind: 'coaching', location_id: LOC_1, period: '2026-Q3', value: { passed: true } })).status).toBe(400)
    const perStudio = { ...TERMS, kpis: TERMS.kpis.map((k) => (k.key === 'coaching' ? { ...k, scope: 'per_studio_half' } : k)) }
    setup(admin(), { versions: [version(PLAN_1, perStudio)] })
    expect((await post({ kind: 'coaching', period: '2026-Q3', value: { passed: true } })).status).toBe(400)
    expect((await post({ kind: 'coaching', location_id: LOC_1, period: '2026-Q3', value: { passed: true } })).status).toBe(201)
  })

  it('400 for a studio the plan does not cover', async () => {
    setup(admin(), { plans: [planRow({ location_ids: [LOC_1] })], versions: [version(PLAN_1, termsFor([LOC_1]))] })
    expect((await post({ ...CLEAN, location_id: LOC_2 })).status).toBe(400)
  })

  it('400 for a body that does not validate', async () => {
    setup(admin())
    expect((await post({ ...CLEAN, value: { score: 120 } })).status).toBe(400)
  })

  it('422 for a debt milestone the entered balances have not reached', async () => {
    const inputs = [
      { id: '00000000-0000-4000-8000-000000000711', plan_id: PLAN_1, kind: 'debt_opening', location_id: null, period: 'plan', value: { amount: 100000 }, entered_by: ME, entered_at: '2026-02-01T10:00:00Z' },
      { id: '00000000-0000-4000-8000-000000000712', plan_id: PLAN_1, kind: 'debt_balance', location_id: null, period: '2026-06-30', value: { amount: 85000 }, entered_by: ME, entered_at: '2026-07-01T10:00:00Z' },
    ]
    const db = setup(admin(), { inputs })
    const ticks = { accountant_confirmed: true, no_new_borrowing: true, cash_reserve_kept: true }
    expect((await post({ kind: 'debt_milestone', period: 'm2', value: ticks })).status).toBe(422)
    expect(db.tables.incentive_inputs).toHaveLength(2)
    expect((await post({ kind: 'debt_milestone', period: 'm6', value: ticks })).status).toBe(422)
    expect((await post({ kind: 'debt_milestone', period: 'm1', value: ticks })).status).toBe(201)
  })

  it('a debt balance may be any day up to today, not after', async () => {
    setup(admin())
    expect((await post({ kind: 'debt_balance', period: '2026-12-16', value: { amount: 1000 } })).status).toBe(422)
    expect((await post({ kind: 'debt_balance', period: '2026-12-15', value: { amount: 1000 } })).status).toBe(201)
  })

  it('a base rise needs the plan to have one and a delivery day not after today', async () => {
    setup(admin())
    expect((await post({ kind: 'base_rise', period: 'plan', value: { delivered_on: '2026-12-16' } })).status).toBe(422)
    expect((await post({ kind: 'base_rise', period: 'plan', value: { delivered_on: '2026-12-15' } })).status).toBe(201)
    const { base_rise: _drop, ...noRise } = TERMS
    setup(admin(), { versions: [version(PLAN_1, noRise)] })
    expect((await post({ kind: 'base_rise', period: 'plan', value: { delivered_on: '2026-12-15' } })).status).toBe(422)
  })

  it('event_cost needs a published UN1T event at a studio of the plan', async () => {
    const events = [
      { id: EVENT_1, location_id: LOC_1, name: 'Example event', slug: 'example', race_date: '2026-11-07', host_id: null, status: 'published' },
      { id: EVENT_HOSTED, location_id: LOC_1, name: 'Hosted event', slug: 'hosted', race_date: '2026-11-08', host_id: HOST, status: 'published' },
    ]
    const db = setup(admin(), { events })
    expect((await post({ kind: 'event_cost', location_id: LOC_1, period: `event:${EVENT_HOSTED}`, value: { cost: 300 } })).status).toBe(422)
    expect((await post({ kind: 'event_cost', location_id: LOC_2, period: `event:${EVENT_1}`, value: { cost: 300 } })).status).toBe(422)
    expect((await post({ kind: 'event_cost', location_id: LOC_1, period: `event:${EVENT_1}`, value: { cost: 300 } })).status).toBe(201)
    expect(db.tables.incentive_inputs).toHaveLength(1)
  })

  it('an event cost is judged by its event\'s QUARTER lock, not its month\'s', async () => {
    const events = [{ id: EVENT_1, location_id: LOC_1, name: 'Example event', slug: 'example', race_date: '2026-11-07', host_id: null, status: 'published' }]
    const monthLock = [{ id: '00000000-0000-4000-8000-000000000601', plan_id: PLAN_1, month: '2026-11-01', status: 'locked', tier: 1, figures: {} }]
    const quarterLock = (quarter) => [{ id: '00000000-0000-4000-8000-000000000611', plan_id: PLAN_1, quarter, status: 'locked', figures: {} }]
    const body = { kind: 'event_cost', location_id: LOC_1, period: `event:${EVENT_1}`, value: { cost: 300 } }
    // Its month locked, its quarter not: the cost is still taken (the quarter is scored on it).
    let db = setup(admin(), { events, results: monthLock })
    expect((await post(body)).status).toBe(201)
    db = setup(admin(), { events, results: monthLock, quarters: quarterLock('2026-Q4') })
    const res = await post(body)
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('That quarter is locked')
    expect(db.tables.incentive_inputs).toHaveLength(0)
    setup(admin(), { events, quarters: quarterLock('2026-Q3') })
    expect((await post(body)).status).toBe(201)
  })

  it('a quarterly figure is taken once its months are locked, and refused once its quarter is', async () => {
    const months = ['2026-07-01', '2026-08-01', '2026-09-01'].map((month, i) => ({
      id: `00000000-0000-4000-8000-00000000062${i}`, plan_id: PLAN_1, month, status: 'locked', tier: 1, figures: {},
    }))
    const gate = { kind: 'profit_gate', period: '2026-Q3', value: { minimum: 100, result: 200 } }
    setup(admin(), { results: months })
    expect((await post(gate)).status).toBe(201)
    expect((await post({ kind: 'coaching', period: '2026-Q3', value: { passed: true } })).status).toBe(201)
    const db = setup(admin(), { results: months, quarters: [{ id: '00000000-0000-4000-8000-000000000611', plan_id: PLAN_1, quarter: '2026-Q3', status: 'locked', figures: {} }] })
    const res = await post(gate)
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('That quarter is locked')
    expect(db.tables.incentive_inputs).toHaveLength(0)
  })

  describe('month_figure (a month-end figure the member record could not give)', () => {
    const FIG = { kind: 'month_figure', location_id: LOC_1, period: '2026-11', value: { measure: 'qualifying', value: 120 }, reason: 'Example reason' }
    const churnTerms = { ...TERMS, kpis: [...TERMS.kpis, { key: 'churn', weight: 0, scope: 'per_studio_half', direction: 'lower_better', threshold: 6, target: 4, stretch: 2 }] }

    it('stores one for a studio of the plan, for this plan only', async () => {
      const db = setup(admin(), { plans: [planRow(), planRow({ id: PLAN_2, profile_id: OTHER })], versions: [version(PLAN_1), version(PLAN_2, TERMS, 2)] })
      const res = await post(FIG)
      expect(res.status).toBe(201)
      expect(db.tables.incentive_inputs).toHaveLength(1)
      expect(db.tables.incentive_inputs[0]).toMatchObject({ plan_id: PLAN_1, kind: 'month_figure', location_id: LOC_1, period: '2026-11', value: { measure: 'qualifying', value: 120 } })
    })

    it('needs a reason even the first time', async () => {
      const db = setup(admin())
      const res = await post({ ...FIG, reason: undefined })
      expect(res.status).toBe(422)
      expect((await res.json()).error).toBe('Say why this figure is entered by hand')
      expect(db.tables.incentive_inputs).toHaveLength(0)
    })

    it('needs a studio, one of the plan\'s', async () => {
      setup(admin())
      expect((await post({ ...FIG, location_id: null })).status).toBe(400)
      expect((await post({ ...FIG, location_id: LOC_X })).status).toBe(400)
    })

    it('422 for a month that has not ended, or is locked', async () => {
      setup(admin())
      expect((await post({ ...FIG, period: '2026-12' })).status).toBe(422)
      const db = setup(admin(), {
        results: [{ id: '00000000-0000-4000-8000-000000000601', plan_id: PLAN_1, month: '2026-11-01', status: 'locked', tier: 1, figures: {} }],
      })
      const res = await post(FIG)
      expect(res.status).toBe(422)
      expect((await res.json()).error).toBe('That month is locked')
      expect(db.tables.incentive_inputs).toHaveLength(0)
    })

    it('judges the month\'s end on the studio\'s own clock', async () => {
      // 23:30 UTC on 30 November: already 1 December at a studio ahead of UTC, still November at a UTC one.
      vi.setSystemTime(new Date('2026-11-30T23:30:00Z'))
      resetLocationZoneCache(LOC_1)
      resetLocationZoneCache(LOC_2)
      const db = setup(admin())
      db.tables.locations = [{ id: LOC_1, timezone: 'Asia/Tokyo' }, { id: LOC_2, timezone: 'UTC' }]
      expect((await post({ ...FIG, location_id: LOC_2 })).status).toBe(422)
      expect((await post(FIG)).status).toBe(201)
      resetLocationZoneCache(LOC_1)
      resetLocationZoneCache(LOC_2)
    })

    it('takes a churn or arrears count only when the plan scores that KPI, and only whole numbers', async () => {
      setup(admin())
      expect((await post({ ...FIG, value: { measure: 'cancellations', value: 3 } })).status).toBe(422)
      expect((await post({ ...FIG, value: { measure: 'behind', value: 3 } })).status).toBe(422)
      setup(admin(), { versions: [version(PLAN_1, churnTerms)] })
      expect((await post({ ...FIG, value: { measure: 'cancellations', value: 3 } })).status).toBe(201)
      expect((await post({ ...FIG, value: { measure: 'start_active', value: 30 } })).status).toBe(201)
      expect((await post({ ...FIG, value: { measure: 'active', value: 30 } })).status).toBe(422)
      expect((await post({ ...FIG, value: { measure: 'qualifying', value: 1.5 } })).status).toBe(400)
      expect((await post({ ...FIG, value: { measure: 'qualifying', value: -1 } })).status).toBe(400)
      expect((await post({ ...FIG, value: { measure: 'churn', value: 3 } })).status).toBe(400)
    })

    it('holds a figure per measure: a cancellations entry never replaces the qualifying one', async () => {
      setup(admin(), { versions: [version(PLAN_1, churnTerms)] })
      expect((await post(FIG)).status).toBe(201)
      expect((await post({ ...FIG, value: { measure: 'cancellations', value: 3 } })).status).toBe(201)
      const rows = (await (await get()).json()).data.filter((r) => r.kind === 'month_figure')
      expect(rows.map((r) => r.value.measure).sort()).toEqual(['cancellations', 'qualifying'])
    })
  })

  describe('entries that would change a locked month\'s pay', () => {
    const lockOf = (month, planId = PLAN_1, n = 1) => ({
      id: `00000000-0000-4000-8000-0000000006${String(n).padStart(2, '0')}`, plan_id: planId, month, status: 'locked', tier: 1, figures: {},
    })
    const NOV = lockOf('2026-11-01')
    const TICKS = { accountant_confirmed: true, no_new_borrowing: true, cash_reserve_kept: true }
    const entry = (n, kind, period, value, enteredAt) => ({
      id: `00000000-0000-4000-8000-0000000007${String(n).padStart(2, '0')}`, plan_id: PLAN_1, kind, location_id: null, period, value,
      reason: null, entered_by: ME, entered_at: enteredAt,
    })
    const errorOf = async (res) => (await res.json()).error

    it('a base rise counted from a locked month is refused until it reopens; one counted from an open month is taken', async () => {
      const db = setup(admin(), { results: [NOV] })
      const res = await post({ kind: 'base_rise', period: 'plan', value: { delivered_on: '2026-10-15' } })
      expect(res.status).toBe(422)
      expect(await errorOf(res)).toBe('Reopen the months back to November 2026 first')
      expect((await post({ kind: 'base_rise', period: 'plan', value: { delivered_on: '2026-11-20' } })).status).toBe(201)
      expect(db.tables.incentive_inputs).toHaveLength(1)
    })

    it('a base rise already paid in a locked month cannot be moved out of it, nor withdrawn', async () => {
      const inputs = [entry(1, 'base_rise', 'plan', { delivered_on: '2026-10-15' }, '2026-10-16T10:00:00Z')]
      const db = setup(admin(), { results: [NOV], inputs })
      const moved = await post({ kind: 'base_rise', period: 'plan', value: { delivered_on: '2026-11-20' }, reason: 'Wrong day' })
      expect(moved.status).toBe(422)
      expect(await errorOf(moved)).toBe('Reopen the months back to November 2026 first')
      const withdrawn = await post({ kind: 'base_rise', period: 'plan', value: { withdrawn: true }, reason: 'Entered by mistake' })
      expect(withdrawn.status).toBe(422)
      expect(await errorOf(withdrawn)).toBe('Reopen the months back to November 2026 first')
      expect(db.tables.incentive_inputs).toHaveLength(1)
    })

    it('a base rise corrected inside the same month is taken even when its start month is locked (no pay changes)', async () => {
      const inputs = [entry(1, 'base_rise', 'plan', { delivered_on: '2026-10-15' }, '2026-10-16T10:00:00Z')]
      const db = setup(admin(), { results: [NOV], inputs })
      expect((await post({ kind: 'base_rise', period: 'plan', value: { delivered_on: '2026-10-20' }, reason: 'Wrong day' })).status).toBe(201)
      expect(db.tables.incentive_inputs).toHaveLength(2)
    })

    it('withdraws a base rise not yet paid in a locked month, only with a reason', async () => {
      const inputs = [entry(1, 'base_rise', 'plan', { delivered_on: '2026-11-10' }, '2026-11-11T10:00:00Z')]
      const db = setup(admin(), { results: [NOV], inputs })
      const bare = await post({ kind: 'base_rise', period: 'plan', value: { withdrawn: true } })
      expect(bare.status).toBe(422)
      expect(await errorOf(bare)).toBe('Say why it is withdrawn')
      const res = await post({ kind: 'base_rise', period: 'plan', value: { withdrawn: true }, reason: 'Entered by mistake' })
      expect(res.status).toBe(201)
      expect(db.tables.incentive_inputs[1]).toMatchObject({ kind: 'base_rise', period: 'plan', value: { withdrawn: true }, reason: 'Entered by mistake' })
      // Withdrawn already: there is nothing left to withdraw.
      const again = await post({ kind: 'base_rise', period: 'plan', value: { withdrawn: true }, reason: 'Again' })
      expect(again.status).toBe(422)
      expect(await errorOf(again)).toBe('There is nothing to withdraw')
    })

    it('a debt milestone is refused when the month it falls due in is locked', async () => {
      const inputs = [
        entry(1, 'debt_opening', 'plan', { amount: 100000 }, '2026-02-01T10:00:00Z'),
        entry(2, 'debt_balance', '2026-06-30', { amount: 85000 }, '2026-07-01T10:00:00Z'),
      ]
      // Confirmed today (15 December), it is due in January.
      setup(admin(), { inputs, results: [NOV, lockOf('2026-12-01', PLAN_1, 2), lockOf('2027-01-01', PLAN_1, 3)] })
      const res = await post({ kind: 'debt_milestone', period: 'm1', value: TICKS })
      expect(res.status).toBe(422)
      expect(await errorOf(res)).toBe('Reopen the months back to January 2027 first')
      setup(admin(), { inputs, results: [NOV] })
      expect((await post({ kind: 'debt_milestone', period: 'm1', value: TICKS })).status).toBe(201)
    })

    it('withdraws a debt milestone with a reason, unless it is in a locked month\'s pay', async () => {
      const inputs = [
        entry(1, 'debt_opening', 'plan', { amount: 100000 }, '2026-02-01T10:00:00Z'),
        entry(2, 'debt_balance', '2026-06-30', { amount: 75000 }, '2026-07-01T10:00:00Z'),
        // m1 confirmed in October: due November (locked). m2 confirmed in December: due January.
        entry(3, 'debt_milestone', 'm1', TICKS, '2026-10-05T10:00:00Z'),
        entry(4, 'debt_milestone', 'm2', TICKS, '2026-12-01T10:00:00Z'),
      ]
      const db = setup(admin(), { inputs, results: [NOV] })
      const paid = await post({ kind: 'debt_milestone', period: 'm1', value: { withdrawn: true }, reason: 'Entered by mistake' })
      expect(paid.status).toBe(422)
      expect(await errorOf(paid)).toBe('Reopen the months back to November 2026 first')
      const bare = await post({ kind: 'debt_milestone', period: 'm2', value: { withdrawn: true } })
      expect(bare.status).toBe(422)
      expect(await errorOf(bare)).toBe('Say why it is withdrawn')
      expect((await post({ kind: 'debt_milestone', period: 'm2', value: { withdrawn: true }, reason: 'Entered by mistake' })).status).toBe(201)
      expect(db.tables.incentive_inputs).toHaveLength(5)
      // A milestone never confirmed has nothing to withdraw.
      const none = await post({ kind: 'debt_milestone', period: 'm3', value: { withdrawn: true }, reason: 'Entered by mistake' })
      expect(none.status).toBe(422)
      expect(await errorOf(none)).toBe('There is nothing to withdraw')
    })

    it('a debt figure that un-reaches a milestone paid in a locked month is taken: the milestone is kept, the locked pay stands', async () => {
      const inputs = [
        entry(1, 'debt_opening', 'plan', { amount: 100000 }, '2026-02-01T10:00:00Z'),
        entry(2, 'debt_balance', '2026-06-30', { amount: 85000 }, '2026-07-01T10:00:00Z'),
        entry(3, 'debt_milestone', 'm1', TICKS, '2026-10-05T10:00:00Z'),
      ]
      const locked = { ...NOV, pay: { lines: [{ kind: 'milestone', label: 'Debt milestone 1', amount: 500 }], total: 500 } }
      const db = setup(admin(), { inputs, results: [locked] })
      expect((await post({ kind: 'debt_balance', period: '2026-06-30', value: { amount: 95000 }, reason: 'Recounted' })).status).toBe(201)
      expect((await post({ kind: 'debt_opening', period: 'plan', value: { amount: 80000 }, reason: 'Recounted' })).status).toBe(201)
      expect(db.tables.incentive_inputs).toHaveLength(5)
      expect(db.tables.incentive_month_results).toEqual([locked])
    })

    it('a debt balance dated in a locked month is taken (a balance alone changes no pay); the locked row is unchanged', async () => {
      const locked = { ...NOV, pay: { lines: [{ kind: 'base', label: 'Base', amount: 4000 }], total: 4000 } }
      const db = setup(admin(), { results: [locked] })
      expect((await post({ kind: 'debt_balance', period: '2026-11-15', value: { amount: 90000 } })).status).toBe(201)
      expect(db.tables.incentive_inputs).toHaveLength(1)
      expect(db.tables.incentive_month_results).toEqual([locked])
    })

    describe('a shared figure', () => {
      const plans = [planRow(), planRow({ id: PLAN_2, profile_id: OTHER, status: 'ended', ends_on: '2026-11-30' })]
      const versions = [version(PLAN_1), version(PLAN_2, TERMS, 2)]

      it('skips an ended plan whose month is locked (its result stands) and saves to the live plan', async () => {
        const db = setup(admin(), { plans, versions, results: [lockOf('2026-11-01', PLAN_2)] })
        expect((await post(CLEAN)).status).toBe(201)
        expect(db.tables.incentive_inputs.map((r) => r.plan_id)).toEqual([PLAN_1])
        // Posted on the ended plan itself, whose own month is locked, it is refused.
        const own = await post({ ...CLEAN, reason: 'Recounted' }, PLAN_2)
        expect(own.status).toBe(422)
        expect(await errorOf(own)).toBe('That month is locked')
        expect(db.tables.incentive_inputs.map((r) => r.plan_id)).toEqual([PLAN_1])
      })

      it('skips an ended plan whose quarter is locked, for the profit gate', async () => {
        const quarters = [{ id: '00000000-0000-4000-8000-000000000611', plan_id: PLAN_2, quarter: '2026-Q3', status: 'locked', figures: {} }]
        const db = setup(admin(), { plans, versions, quarters })
        expect((await post({ kind: 'profit_gate', period: '2026-Q3', value: { minimum: 100, result: 200 } })).status).toBe(201)
        expect(db.tables.incentive_inputs.map((r) => r.plan_id)).toEqual([PLAN_1])
      })

      it('skips a LIVE plan whose month is locked too, while the posting plan\'s own month is open', async () => {
        const db = setup(admin(), { plans, versions, results: [lockOf('2026-11-01', PLAN_1)] })
        const res = await post(CLEAN, PLAN_2)
        expect(res.status).toBe(201)
        expect(db.tables.incentive_inputs.map((r) => r.plan_id)).toEqual([PLAN_2])
      })

      it('refuses when the posting plan\'s own month is locked, whatever the others', async () => {
        const db = setup(admin(), { plans, versions, results: [lockOf('2026-11-01', PLAN_1)] })
        const res = await post(CLEAN)
        expect(res.status).toBe(422)
        expect(await errorOf(res)).toBe('That month is locked')
        expect(db.tables.incentive_inputs).toHaveLength(0)
      })

      it('a plan added after January was locked on another can enter January\'s cleanliness; the locked result is untouched', async () => {
        vi.setSystemTime(new Date('2027-02-15T10:00:00Z'))
        const late = [planRow(), planRow({ id: PLAN_2, profile_id: OTHER, starts_on: '2027-01-01' })]
        const lockedJan = { ...lockOf('2027-01-01', PLAN_1), pay: { lines: [], total: 4000 } }
        const db = setup(admin(), { plans: late, versions, results: [lockedJan] })
        const res = await post({ ...CLEAN, period: '2027-01' }, PLAN_2)
        expect(res.status).toBe(201)
        expect(db.tables.incentive_inputs.map((r) => r.plan_id)).toEqual([PLAN_2])
        expect(db.tables.incentive_month_results).toEqual([lockedJan])
      })

      it('refuses when every plan it would go to is skipped', async () => {
        const db = setup(admin(), { plans: [plans[1]], versions: [versions[1]], results: [lockOf('2026-11-01', PLAN_2)] })
        const res = await post(CLEAN, PLAN_2)
        expect(res.status).toBe(422)
        expect(await errorOf(res)).toBe('That month is locked')
        expect(db.tables.incentive_inputs).toHaveLength(0)
      })
    })
  })

  it('throws (500) when the insert fails, never a 201', async () => {
    setup(admin(), { errors: { incentive_inputs: { insert: { message: 'boom' } } } })
    const res = await post(CLEAN)
    expect(res.status).toBe(500)
  })
})

describe('GET /api/incentive-plans/[id]/inputs', () => {
  const inputs = [
    { id: '00000000-0000-4000-8000-000000000721', plan_id: PLAN_1, kind: 'cleanliness', location_id: LOC_1, period: '2026-11', value: { score: 70 }, entered_by: ME, entered_at: '2026-12-01T10:00:00Z' },
    { id: '00000000-0000-4000-8000-000000000722', plan_id: PLAN_1, kind: 'cleanliness', location_id: LOC_1, period: '2026-11', value: { score: 90 }, reason: 'Recounted', entered_by: ME, entered_at: '2026-12-02T10:00:00Z' },
    { id: '00000000-0000-4000-8000-000000000723', plan_id: PLAN_2, kind: 'cleanliness', location_id: LOC_1, period: '2026-11', value: { score: 10 }, entered_by: ME, entered_at: '2026-12-03T10:00:00Z' },
  ]

  it('the holder reads the latest inputs of their own plan', async () => {
    setup(person(), { inputs })
    const res = await get()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data).toHaveLength(1)
    expect(body.data[0].value.score).toBe(90)
  })

  const gate = { id: '00000000-0000-4000-8000-000000000724', plan_id: PLAN_1, kind: 'profit_gate', location_id: null, period: '2026-Q3', value: { minimum: 1000, result: 2000 }, reason: 'Example reason', entered_by: OTHER, entered_at: '2026-10-05T10:00:00Z' }

  it('the holder never reads an event\'s cost (with the margin it gives the sales away)', async () => {
    const cost = { id: '00000000-0000-4000-8000-000000000725', plan_id: PLAN_1, kind: 'event_cost', location_id: LOC_1, period: `event:${EVENT_1}`, value: { cost: 300 }, entered_by: OTHER, entered_at: '2026-11-08T10:00:00Z' }
    setup(person(), { inputs: [...inputs, cost] })
    expect((await (await get()).json()).data.some((r) => r.kind === 'event_cost')).toBe(false)
    setup(admin(), { inputs: [...inputs, cost] })
    expect((await (await get()).json()).data.find((r) => r.kind === 'event_cost').value).toEqual({ cost: 300 })
  })

  it('the holder sees whether the profit gate passed, never the figures, nor who entered a figure or why', async () => {
    setup(person(), { inputs: [...inputs, gate] })
    const body = await (await get()).json()
    const row = body.data.find((r) => r.kind === 'profit_gate')
    expect(row.value).toEqual({ passed: true })
    expect(body.data.every((r) => !('entered_by' in r) && !('reason' in r))).toBe(true)
    setup(person(), { inputs: [{ ...gate, value: { minimum: 3000, result: 2000 } }] })
    expect((await (await get()).json()).data[0].value).toEqual({ passed: false })
  })

  it('an admin and an owner of every studio read full rows', async () => {
    setup(admin(), { inputs: [...inputs, gate] })
    let row = (await (await get()).json()).data.find((r) => r.kind === 'profit_gate')
    expect(row).toMatchObject({ value: { minimum: 1000, result: 2000 }, reason: 'Example reason', entered_by: OTHER })
    setup(person({ id: OTHER, rolesByLocation: { [LOC_1]: 'owner', [LOC_2]: 'owner' } }), { inputs: [...inputs, gate] })
    row = (await (await get()).json()).data.find((r) => r.kind === 'profit_gate')
    expect(row).toMatchObject({ value: { minimum: 1000, result: 2000 }, reason: 'Example reason', entered_by: OTHER })
  })

  it('404 for an owner of one of the two studios', async () => {
    setup(person({ id: OTHER, rolesByLocation: { [LOC_1]: 'owner', [LOC_2]: 'staff' } }), { inputs })
    expect((await get()).status).toBe(404)
  })

  it('404 for an unknown plan', async () => {
    setup(admin())
    expect((await get('00000000-0000-4000-8000-0000000009ff')).status).toBe(404)
  })
})
