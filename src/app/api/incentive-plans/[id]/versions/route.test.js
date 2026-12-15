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
import {
  ORG_B, LOC_1, LOC_2, LOC_X, PLAN_1, TERMS, admin, person, planRow, versionRow, jsonReq, ctx,
} from '../../../../../../tests/helpers/incentive-routes.js'

function setup(user, plan = planRow(), errors) {
  const db = createFakeDb({
    tables: { incentive_plans: [plan], incentive_plan_versions: [versionRow()] },
    errors,
  })
  createServerClient.mockReturnValue(db)
  getCurrentUser.mockResolvedValue(user)
  return db
}
const post = (b, id = PLAN_1) => POST(jsonReq(`/api/incentive-plans/${id}/versions`, b), ctx(id))
const NEW_TERMS = { ...TERMS, base: 4500 }

beforeEach(() => vi.clearAllMocks())

describe('POST /api/incentive-plans/[id]/versions', () => {
  it('adds a version and stamps updated_at', async () => {
    const db = setup(admin())
    const res = await post({ effective_from: '2027-01-01', terms: NEW_TERMS })
    expect(res.status).toBe(201)
    expect(db.tables.incentive_plan_versions).toHaveLength(2)
    expect(db.tables.incentive_plan_versions.at(-1).terms.base).toBe(4500)
    expect(db.tables.incentive_plans[0].updated_at).toBeTruthy()
  })

  it('404 for an owner of every studio who is not an organisation admin', async () => {
    const db = setup(person({ rolesByLocation: { [LOC_1]: 'owner', [LOC_2]: 'owner' } }))
    expect((await post({ effective_from: '2027-01-01', terms: NEW_TERMS })).status).toBe(404)
    expect(db.tables.incentive_plan_versions).toHaveLength(1)
  })

  it('404 for an admin of another organisation and for an unknown plan', async () => {
    setup(admin({ orgAdminOrgIds: [ORG_B] }))
    expect((await post({ effective_from: '2027-01-01', terms: NEW_TERMS })).status).toBe(404)
    setup(admin())
    expect((await post({ effective_from: '2027-01-01', terms: NEW_TERMS }, '00000000-0000-4000-8000-0000000009ff')).status).toBe(404)
  })

  it('400 for terms that do not validate', async () => {
    setup(admin())
    expect((await post({ effective_from: '2027-01-01', terms: { ...TERMS, kpis: [] } })).status).toBe(400)
  })

  it('422 when a tier names a studio the plan does not cover', async () => {
    setup(admin(), planRow({ location_ids: [LOC_1] }))
    const res = await post({ effective_from: '2027-01-01', terms: NEW_TERMS })
    expect(res.status).toBe(422) // TERMS name LOC_2 too
    expect(LOC_X).toBeTruthy()
  })

  it('409 for an ended plan, and for a date that already has terms', async () => {
    setup(admin(), planRow({ status: 'ended' }))
    expect((await post({ effective_from: '2027-01-01', terms: NEW_TERMS })).status).toBe(409)
    setup(admin(), planRow(), { incentive_plan_versions: { insert: { code: '23505', message: 'duplicate' } } })
    expect((await post({ effective_from: '2026-01-01', terms: NEW_TERMS })).status).toBe(409)
  })
})
