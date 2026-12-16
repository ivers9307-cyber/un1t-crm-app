import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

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
import { createFakeDb } from '../../../../../../tests/helpers/fake-db.js'
import {
  ORG_B, LOC_1, LOC_2, OTHER, PLAN_1, TERMS, person, admin, planRow, versionRow, ctx,
} from '../../../../../../tests/helpers/incentive-routes.js'

const V_OLD = '00000000-0000-4000-8000-000000000311'
const V_NOW = '00000000-0000-4000-8000-000000000312'
const V_NEXT = '00000000-0000-4000-8000-000000000313'

function setup(user, plans = [planRow()]) {
  const db = createFakeDb({
    tables: {
      incentive_plans: plans,
      incentive_plan_versions: [
        versionRow({ id: V_OLD, effective_from: '2026-01-01' }),
        versionRow({ id: V_NOW, effective_from: '2026-12-01', terms: { ...TERMS, base: 4100 } }),
        versionRow({ id: V_NEXT, effective_from: '2027-02-01', terms: { ...TERMS, base: 4500 } }),
      ],
      locations: [{ id: LOC_1, timezone: 'UTC' }, { id: LOC_2, timezone: 'UTC' }],
    },
  })
  createServerClient.mockReturnValue(db)
  getCurrentUser.mockResolvedValue(user)
  return db
}
const get = (id = PLAN_1) => GET(new Request(`http://x/api/incentive-plans/${id}/terms`), ctx(id))

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T10:00:00Z') })
})
afterEach(() => vi.useRealTimers())

describe('GET /api/incentive-plans/[id]/terms', () => {
  it('401 without a session', async () => {
    setup(null)
    expect((await get()).status).toBe(401)
  })

  it('gives an admin the terms in force today and reads no live figures', async () => {
    setup(admin())
    const res = await get()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.version).toEqual({ id: V_NOW, effective_from: '2026-12-01', terms: { ...TERMS, base: 4100 } })
    expect(Object.keys(body.data)).toEqual(['version'])
    expect(loadPlanMeasures).not.toHaveBeenCalled()
  })

  it('404 for an owner of every studio who is not an organisation admin', async () => {
    setup(person({ id: OTHER, rolesByLocation: { [LOC_1]: 'owner', [LOC_2]: 'owner' } }))
    expect((await get()).status).toBe(404)
  })

  it('404 for the holder of the plan', async () => {
    setup(person())
    expect((await get()).status).toBe(404)
  })

  it('404 for an admin of another organisation, an unknown plan and a bad id', async () => {
    setup(admin({ orgAdminOrgIds: [ORG_B] }))
    expect((await get()).status).toBe(404)
    setup(admin())
    expect((await get('00000000-0000-4000-8000-0000000009ff')).status).toBe(404)
    expect((await get('nope')).status).toBe(404)
    expect(loadPlanMeasures).not.toHaveBeenCalled()
  })
})
