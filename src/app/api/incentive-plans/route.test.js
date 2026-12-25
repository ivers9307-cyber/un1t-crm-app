import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/auth', async () => {
  const actual = await vi.importActual('@/lib/auth')
  return { ...actual, getCurrentUser: vi.fn() }
})
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/log', async () => {
  const actual = await vi.importActual('@/lib/log')
  return { ...actual, logError: vi.fn() }
})
vi.mock('@/lib/incentive-measures', () => ({ loadPlanMeasures: vi.fn() }))
import { logError } from '@/lib/log'
import { loadPlanMeasures } from '@/lib/incentive-measures'

import { GET, POST } from './route'
import { GET as GET_ONE } from './[id]/route'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { createFakeDb } from '../../../../tests/helpers/fake-db.js'
import {
  ORG_B, LOC_1, LOC_2, LOC_X, ME, OTHER, ADMIN, PLAN_1, PLAN_2, TERMS, admin, person, planRow, versionRow, jsonReq,
} from '../../../../tests/helpers/incentive-routes.js'

const NEW_PERSON = '00000000-0000-4000-8000-000000000104'
const INACTIVE = '00000000-0000-4000-8000-000000000106'
const CONTRACTOR = '00000000-0000-4000-8000-000000000105'

function setup(user, over = {}) {
  const db = createFakeDb({
    tables: {
      incentive_plans: [
        planRow({ starts_on: '2026-12-01' }),
        planRow({ id: PLAN_2, profile_id: OTHER, location_ids: [LOC_1], starts_on: '2026-12-01' }),
      ],
      incentive_plan_versions: [versionRow(), versionRow({ id: '00000000-0000-4000-8000-000000000302', plan_id: PLAN_2 })],
      incentive_month_results: [],
      profiles: [
        { id: ME, full_name: 'Test Person', active: true },
        { id: OTHER, full_name: 'Other Person' },
        { id: NEW_PERSON, full_name: 'New Person', employment_type: 'fte', is_service_account: false, active: true },
        { id: INACTIVE, full_name: 'Gone Person', employment_type: 'fte', is_service_account: false, active: false },
        { id: CONTRACTOR, full_name: 'Contract Person', employment_type: 'contractor', is_service_account: false, active: true },
        { id: ADMIN, full_name: 'Admin Person' },
      ],
      locations: [
        { id: LOC_1, organization_id: '00000000-0000-4000-8000-0000000000a1', timezone: 'UTC' },
        { id: LOC_2, organization_id: '00000000-0000-4000-8000-0000000000a1', timezone: 'UTC' },
        { id: LOC_X, organization_id: ORG_B, timezone: 'UTC' },
      ],
      profile_locations: [
        { profile_id: NEW_PERSON, location_id: LOC_1 },
        { profile_id: ME, location_id: LOC_1 },
        { profile_id: CONTRACTOR, location_id: LOC_1 },
        { profile_id: INACTIVE, location_id: LOC_1 },
      ],
      ...over.tables,
    },
    errors: over.errors,
  })
  createServerClient.mockReturnValue(db)
  getCurrentUser.mockResolvedValue(user)
  return db
}

const body = (over = {}) => ({
  profile_id: NEW_PERSON,
  location_ids: [LOC_1, LOC_2],
  role_label: 'General manager',
  starts_on: '2026-12-01',
  terms: TERMS,
  ...over,
})
const post = (b) => POST(jsonReq('/api/incentive-plans', b))
const list = () => GET(new Request('http://x/api/incentive-plans'))

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T10:00:00Z') })
})
afterEach(() => vi.useRealTimers())

describe('GET /api/incentive-plans', () => {
  it('401 without a session', async () => {
    setup(null)
    expect((await list()).status).toBe(401)
  })

  it('gives an admin every plan with name, label, tier and pay', async () => {
    setup(admin())
    const { data } = await (await list()).json()
    expect(data.map((p) => p.id).sort()).toEqual([PLAN_1, PLAN_2].sort())
    const mine = data.find((p) => p.id === PLAN_1)
    expect(mine).toMatchObject({ person_name: 'Test Person', role_label: 'Head coach', paid_tier: 0, bonus_so_far: null })
    expect(mine.provisional_pay).toMatchObject({ base: 4000, supplement: 0, total: 4000 })
  })

  it('gives staff only their own plan, never another person\'s', async () => {
    setup(person())
    const { data } = await (await list()).json()
    expect(data.map((p) => p.id)).toEqual([PLAN_1])
  })

  it('gives a contractor nothing and an owner of one studio nothing of a two-studio plan', async () => {
    setup(person({ employment_type: 'contractor' }))
    expect((await (await list()).json()).data).toEqual([])
    setup(person({ id: OTHER, rolesByLocation: { [LOC_1]: 'owner', [LOC_2]: 'staff' }, employment_type: 'fte' }))
    expect((await (await list()).json()).data.map((p) => p.id)).toEqual([PLAN_2])
  })

  it('pays a locked supplement inside the tier, never on top', async () => {
    const months = ['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01', '2026-05-01', '2026-06-01', '2026-07-01', '2026-08-01']
    const rows = months.map((m, i) => ({ id: `00000000-0000-4000-8000-00000000040${i}`, plan_id: PLAN_1, month: m, status: 'locked', tier: 2, figures: {} }))
    const db = setup(admin(), { tables: { incentive_month_results: rows, incentive_plans: [planRow({ starts_on: '2026-01-01' })] } })
    vi.useFakeTimers({ now: new Date('2026-09-10T10:00:00Z') })
    try {
      const { data } = await (await list()).json()
      const mine = data.find((p) => p.id === PLAN_1)
      expect(mine.paid_tier).toBe(2)
      expect(mine.provisional_pay.total).toBe(4400) // 4000 + tier 2 supplement 400
    } finally {
      vi.useRealTimers()
    }
    expect(db.calls.length).toBeGreaterThan(0)
  })
})

describe('GET /api/incentive-plans, pay now is the plan page\'s pay (INCPLAN.3)', () => {
  it('a milestone due this month gives the same total, with the same lines, in the list and on the plan page', async () => {
    vi.setSystemTime(new Date('2027-02-15T10:00:00Z'))
    const studio = { qualifying: 0, counts: { churn: [{ num: 1, den: 100 }], arrears: null, attendance: { num: 60, den: 100 }, trial: null } }
    loadPlanMeasures.mockResolvedValue({
      month: '2027-02-01', quarter: { from: '2027-01-01', to: '2027-03-31' }, byLocation: { [LOC_1]: studio, [LOC_2]: studio }, unknown: [],
    })
    const terms = { ...TERMS, debt: { per_milestone: 100, milestones: 3 } }
    const tables = {
      incentive_plans: [planRow({ starts_on: '2027-01-01' })],
      incentive_plan_versions: [versionRow({ effective_from: '2027-01-01', terms })],
      incentive_month_results: [{
        id: '00000000-0000-4000-8000-000000000451', plan_id: PLAN_1, month: '2027-01-01', status: 'locked', tier: 0, figures: {},
        pay: { lines: [{ kind: 'base', label: 'Base', amount: 4000 }], total: 4000 },
      }],
      incentive_inputs: [{
        id: '00000000-0000-4000-8000-000000000452', plan_id: PLAN_1, kind: 'debt_milestone', location_id: null, period: 'm1',
        value: { accountant_confirmed: true, no_new_borrowing: true, cash_reserve_kept: true }, reason: null, entered_by: ADMIN, entered_at: '2027-01-20T10:00:00Z',
      }],
    }
    setup(admin(), { tables })
    const row = (await (await list()).json()).data.find((r) => r.id === PLAN_1)
    setup(admin(), { tables })
    const res = await GET_ONE(new Request(`http://x/api/incentive-plans/${PLAN_1}`), { params: Promise.resolve({ id: PLAN_1 }) })
    const detail = (await res.json()).data
    expect(detail.pay.total).toBe(4100)
    expect(row.provisional_pay).toEqual({ base: 4000, supplement: 0, total: 4100, lines: detail.pay.lines })
    expect(row.provisional_pay.lines.map((l) => l.kind)).toEqual(['base', 'tier', 'milestone'])
  })
})

describe('GET /api/incentive-plans, a tier that is not known', () => {
  it('shows no tier and no pay for a plan with a past month end that has no stored result', async () => {
    setup(admin(), { tables: { incentive_plans: [planRow({ starts_on: '2026-10-01' })] } })
    const { data } = await (await list()).json()
    expect(data[0].paid_tier).toBeNull()
    expect(data[0].provisional_pay).toMatchObject({ base: 4000, supplement: null, total: null })
  })
})

describe('GET /api/incentive-plans, the bonus so far', () => {
  const pct = (num) => ({ num, den: 100 })
  const closedMeasures = {
    month: '2026-03-01',
    quarter: { from: '2026-01-01', to: '2026-03-31' },
    byLocation: {
      [LOC_1]: { churnPct: 4, counts: { churn: [pct(4)], arrears: null, attendance: pct(60), trial: null } },
      [LOC_2]: { churnPct: 4, counts: { churn: [pct(4)], arrears: null, attendance: pct(60), trial: null } },
    },
    unknown: [],
  }
  const gate = (period, n) => ({
    id: `00000000-0000-4000-8000-00000000080${n}`, plan_id: PLAN_1, kind: 'profit_gate', location_id: null, period,
    value: { minimum: 100, result: 200 }, reason: null, entered_by: ADMIN, entered_at: '2026-12-01T10:00:00Z',
  })
  const yearPlans = { incentive_plans: [planRow(), planRow({ id: PLAN_2, profile_id: OTHER, location_ids: [LOC_1], starts_on: '2026-12-01' })] }

  it('fills the bonus so far from the closed quarters', async () => {
    loadPlanMeasures.mockResolvedValue(closedMeasures)
    setup(admin(), { tables: { ...yearPlans, incentive_inputs: [gate('2026-Q1', 1), gate('2026-Q2', 2), gate('2026-Q3', 3)] } })
    const { data } = await (await list()).json()
    // Every KPI at target each closed quarter: 1000 a quarter, three of four so far.
    expect(data.find((r) => r.id === PLAN_1).bonus_so_far).toBe(750)
    expect(data.find((r) => r.id === PLAN_1).bonus_quarters).toBe(3)
    // The quarters the plan covers this year, the amount's divisor: a plan from 1 December has one.
    expect(data.find((r) => r.id === PLAN_1).bonus_of).toBe(4)
    expect(data.find((r) => r.id === PLAN_2).bonus_of).toBe(1)
    expect(data.find((r) => r.id === PLAN_2).bonus_so_far).toBeNull()
    // No closed quarter yet: the list says the bonus starts after the first, not "awaiting sign-off".
    expect(data.find((r) => r.id === PLAN_2)).toMatchObject({ bonus_quarters: 0, bonus_unreadable: false })
    // The list reads only the closed quarters, never the open one.
    expect(loadPlanMeasures.mock.calls.every(([, , opts]) => typeof opts?.quarter === 'string')).toBe(true)
  })

  it('has no bonus so far while a closed quarter\'s gate is not entered, and a list that still answers when inputs cannot be read', async () => {
    loadPlanMeasures.mockResolvedValue(closedMeasures)
    setup(admin(), { tables: { ...yearPlans, incentive_inputs: [gate('2026-Q1', 1)] } })
    expect((await (await list()).json()).data.find((r) => r.id === PLAN_1).bonus_so_far).toBeNull()
    setup(admin(), { tables: yearPlans, errors: { incentive_inputs: { select: { message: 'boom' } } } })
    const res = await list()
    expect(res.status).toBe(200)
    const row = (await res.json()).data.find((r) => r.id === PLAN_1)
    expect(row.bonus_so_far).toBeNull()
    expect(row.bonus_unreadable).toBe(true)
  })

  it('reads a locked quarter\'s total from its stored row, with no measures read for it (INCPLAN.3)', async () => {
    loadPlanMeasures.mockResolvedValue(closedMeasures)
    const q1 = {
      id: '00000000-0000-4000-8000-000000000901', plan_id: PLAN_1, quarter: '2026-Q1', status: 'locked', total: 600,
      figures: { key: '2026-Q1', kpis: [], quarter_total: 600, profit_gate: { passed: true } }, locked_at: '2026-04-02T10:00:00Z',
    }
    setup(admin(), { tables: { ...yearPlans, incentive_quarter_results: [q1], incentive_inputs: [gate('2026-Q2', 2), gate('2026-Q3', 3)] } })
    const row = (await (await list()).json()).data.find((r) => r.id === PLAN_1)
    expect(row.bonus_so_far).toBe(650) // (600 + 1000 + 1000) / 4
    expect(loadPlanMeasures.mock.calls.map(([, , o]) => o?.quarter).sort()).toEqual(['2026-Q2', '2026-Q3'])
    setup(admin(), { tables: yearPlans, errors: { incentive_quarter_results: { select: { message: 'boom' } } } })
    const unread = (await (await list()).json()).data.find((r) => r.id === PLAN_1)
    expect(unread).toMatchObject({ bonus_so_far: null, bonus_unreadable: true })
  })
})

describe('POST /api/incentive-plans', () => {
  it('404 for an owner who is not an organisation admin', async () => {
    const db = setup(person({ rolesByLocation: { [LOC_1]: 'owner', [LOC_2]: 'owner' } }))
    expect((await post(body())).status).toBe(404)
    expect(db.tables.incentive_plans).toHaveLength(2)
  })

  it('401 without a session', async () => {
    setup(null)
    expect((await post(body())).status).toBe(401)
  })

  it('creates the plan and its first version, in the caller\'s organisation', async () => {
    const db = setup(admin())
    const res = await post(body())
    expect(res.status).toBe(201)
    const { data } = await res.json()
    expect(data.plan.organization_id).toBe('00000000-0000-4000-8000-0000000000a1')
    expect(data.plan.created_by).toBe(ADMIN)
    expect(db.tables.incentive_plans).toHaveLength(3)
    expect(db.tables.incentive_plan_versions.at(-1)).toMatchObject({ plan_id: data.plan.id, effective_from: '2026-12-01' })
  })

  it('refuses a body that names an organisation (the organisation is the caller\'s)', async () => {
    setup(admin())
    expect((await post({ ...body(), organization_id: ORG_B })).status).toBe(400)
  })

  it('422 for an inactive profile', async () => {
    const db = setup(admin())
    expect((await post(body({ profile_id: INACTIVE }))).status).toBe(422)
    expect(db.tables.incentive_plans).toHaveLength(2)
  })

  it('422 for a contractor', async () => {
    const db = setup(admin())
    const res = await post(body({ profile_id: CONTRACTOR }))
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('Contractors do not have incentive plans')
    expect(db.tables.incentive_plans).toHaveLength(2)
  })

  it('422 for a studio of another organisation', async () => {
    setup(admin())
    const terms = { ...TERMS, tiers: [{ tier: 1, supplement: 200, thresholds: { [LOC_1]: 100, [LOC_X]: 80 } }] }
    expect((await post(body({ location_ids: [LOC_1, LOC_X], terms }))).status).toBe(422)
  })

  it('409 for a second active plan, and when the unique index says so', async () => {
    setup(admin())
    expect((await post(body({ profile_id: ME }))).status).toBe(409)
    setup(admin(), { errors: { incentive_plans: { insert: { code: '23505', message: 'duplicate' } } } })
    expect((await post(body())).status).toBe(409)
  })

  it('allows a new plan once the old one has ended', async () => {
    setup(admin(), { tables: { incentive_plans: [planRow({ profile_id: NEW_PERSON, status: 'ended' })] } })
    expect((await post(body())).status).toBe(201)
  })

  it('ends an old plan whose last day has passed, then creates the new one', async () => {
    const db = setup(admin(), { tables: { incentive_plans: [planRow({ profile_id: NEW_PERSON, ends_on: '2026-12-01' })] } })
    const res = await post(body())
    expect(res.status).toBe(201)
    expect(db.tables.incentive_plans.find((p) => p.id === PLAN_1)).toMatchObject({ status: 'ended', ends_on: '2026-12-01' })
    expect(db.tables.incentive_plans).toHaveLength(2)
  })

  it('409 for a lapsed plan of another organisation, which is left untouched', async () => {
    const db = setup(admin(), { tables: { incentive_plans: [planRow({ profile_id: NEW_PERSON, organization_id: ORG_B, location_ids: [LOC_X], ends_on: '2026-12-01' })] } })
    expect((await post(body())).status).toBe(409)
    expect(db.tables.incentive_plans[0].status).toBe('active')
    expect(db.tables.incentive_plans).toHaveLength(1)
  })

  it('409 while the old plan still has a last day to come', async () => {
    const db = setup(admin(), { tables: { incentive_plans: [planRow({ profile_id: NEW_PERSON, ends_on: '2026-12-31' })] } })
    expect((await post(body())).status).toBe(409)
    expect(db.tables.incentive_plans[0].status).toBe('active')
    expect(db.tables.incentive_plans).toHaveLength(1)
  })

  it('422 for a person who does not work in the organisation', async () => {
    setup(admin(), { tables: { profile_locations: [] } })
    expect((await post(body())).status).toBe(422)
  })

  it('400 for a body that is not a plan', async () => {
    setup(admin())
    expect((await post({ profile_id: NEW_PERSON })).status).toBe(400)
  })

  it('removes the plan when its terms cannot be saved', async () => {
    const db = setup(admin(), { errors: { incentive_plan_versions: { insert: { message: 'boom' } } } })
    expect((await post(body())).status).toBe(500)
    expect(db.tables.incentive_plans).toHaveLength(2)
  })

  it('logs the plan to remove by hand when the clean-up delete fails too', async () => {
    const db = setup(admin(), { errors: { incentive_plan_versions: { insert: { message: 'boom' } }, incentive_plans: { delete: { message: 'nope' } } } })
    expect((await post(body())).status).toBe(500)
    expect(db.tables.incentive_plans).toHaveLength(3)
    const messages = logError.mock.calls.map((c) => c[1])
    expect(messages).toContain('could not remove a plan with no terms')
    expect(messages).toContain('first version not saved; removing the plan')
    const orphan = logError.mock.calls.find((c) => c[1] === 'could not remove a plan with no terms')
    expect(orphan[2].plan_id).toBeTruthy()
  })
})
