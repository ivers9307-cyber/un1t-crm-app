import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/auth', async () => {
  const actual = await vi.importActual('@/lib/auth')
  return { ...actual, getCurrentUser: vi.fn() }
})
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))

import { POST } from './route'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { createFakeDb } from '../../../../../../tests/helpers/fake-db.js'
import { ORG_B, LOC_1, LOC_2, PLAN_1, admin, person, planRow, jsonReq, ctx } from '../../../../../../tests/helpers/incentive-routes.js'

function setup(user, plan = planRow()) {
  const db = createFakeDb({
    tables: { incentive_plans: [plan], locations: [{ id: LOC_1, timezone: 'UTC' }, { id: LOC_2, timezone: 'UTC' }] },
  })
  createServerClient.mockReturnValue(db)
  getCurrentUser.mockResolvedValue(user)
  return db
}
const end = (b = {}, id = PLAN_1) => POST(jsonReq(`/api/incentive-plans/${id}/end`, b), ctx(id))

beforeEach(() => vi.clearAllMocks())

describe('POST /api/incentive-plans/[id]/end', () => {
  it('ends the plan on the given day and stamps updated_at', async () => {
    const db = setup(admin())
    const res = await end({ ends_on: '2026-06-30' })
    expect(res.status).toBe(200)
    expect(db.tables.incentive_plans[0]).toMatchObject({ status: 'ended', ends_on: '2026-06-30' })
    expect(db.tables.incentive_plans[0].updated_at).toBeTruthy()
  })

  it('a future last day keeps the plan active and writes ends_on only', async () => {
    const db = setup(admin())
    const res = await end({ ends_on: '2999-12-31' })
    expect(res.status).toBe(200)
    expect(db.tables.incentive_plans[0]).toMatchObject({ status: 'active', ends_on: '2999-12-31' })
    expect((await res.json()).data).toMatchObject({ status: 'active', ends_on: '2999-12-31' })
  })

  it('a last day of today or earlier ends it now', async () => {
    const db = setup(admin())
    expect((await end({ ends_on: '2026-02-01' })).status).toBe(200)
    expect(db.tables.incentive_plans[0]).toMatchObject({ status: 'ended', ends_on: '2026-02-01' })
  })

  it('defaults the day to the studio\'s today', async () => {
    const db = setup(admin())
    expect((await end()).status).toBe(200)
    expect(db.tables.incentive_plans[0].ends_on).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('404 for someone who is not an organisation admin, for another organisation and for an unknown plan', async () => {
    const db = setup(person({ rolesByLocation: { [LOC_1]: 'owner', [LOC_2]: 'owner' } }))
    expect((await end()).status).toBe(404)
    setup(admin({ orgAdminOrgIds: [ORG_B] })); expect((await end()).status).toBe(404)
    setup(admin()); expect((await end({}, '00000000-0000-4000-8000-0000000009ff')).status).toBe(404)
    expect(db.tables.incentive_plans[0].status).toBe('active')
  })

  it('409 for a plan that has already ended', async () => {
    setup(admin(), planRow({ status: 'ended', ends_on: '2026-06-30' }))
    expect((await end()).status).toBe(409)
  })

  it('422 for a day before the plan starts', async () => {
    setup(admin())
    expect((await end({ ends_on: '2025-12-31' })).status).toBe(422)
  })
})
