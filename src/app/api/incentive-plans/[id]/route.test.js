import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/auth', async () => {
  const actual = await vi.importActual('@/lib/auth')
  return { ...actual, getCurrentUser: vi.fn() }
})
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/incentive-measures', () => ({ loadPlanMeasures: vi.fn() }))

import { GET } from './route'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { loadPlanMeasures } from '@/lib/incentive-measures'
import { createFakeDb } from '../../../../../tests/helpers/fake-db.js'
import {
  ORG_B, LOC_1, LOC_2, LOC_X, ME, OTHER, PLAN_1, PLAN_B, person, admin, planRow, versionRow, ctx,
} from '../../../../../tests/helpers/incentive-routes.js'

const MONTH = '2026-12-01'
const measures = (over = {}) => ({
  month: MONTH,
  quarter: { from: '2026-10-01', to: '2026-12-31' },
  byLocation: {
    [LOC_1]: { qualifying: 160, churnPct: 3, arrearsPct: 1, attendancePct: 65, trialPct: 20, today: '2026-12-15', month: MONTH },
    [LOC_2]: { qualifying: 130, churnPct: 5, arrearsPct: 1, attendancePct: 55, trialPct: 20, today: '2026-12-15', month: MONTH },
  },
  unknown: [],
  ...over,
})

function setup(user, { plans = [planRow()] } = {}) {
  const db = createFakeDb({
    tables: {
      incentive_plans: plans,
      incentive_plan_versions: [versionRow()],
      incentive_month_results: [],
      profiles: [{ id: ME, full_name: 'Test Person' }],
      locations: [{ id: LOC_1, timezone: 'UTC' }, { id: LOC_2, timezone: 'UTC' }],
    },
  })
  createServerClient.mockReturnValue(db)
  getCurrentUser.mockResolvedValue(user)
  return db
}
const get = (id = PLAN_1) => GET(new Request(`http://x/api/incentive-plans/${id}`), ctx(id))

beforeEach(() => {
  vi.clearAllMocks()
  loadPlanMeasures.mockResolvedValue(measures())
})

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

  it('pays the base plus the tier supplement, whole cents, tier none in a first month', async () => {
    setup(admin())
    const { data } = await (await get()).json()
    expect(data.paid_tier).toBe(0) // the live tier sets NEXT month's pay
    expect(data.pay).toEqual({ base: 4000, supplement: 0, total: 4000 })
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
  })
})
