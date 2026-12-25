import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/auth', async () => {
  const actual = await vi.importActual('@/lib/auth')
  return { ...actual, getCurrentUser: vi.fn() }
})
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
// The month snapshot has its own tests; here it answers a complete month.
vi.mock('@/lib/incentive-month-snapshot', () => ({ monthSnapshot: vi.fn() }))

import { randomUUID } from 'node:crypto'
import { POST } from './route'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { monthSnapshot } from '@/lib/incentive-month-snapshot'
import { resetLocationZoneCache } from '@/lib/location-time'
import { createFakeDb } from '../../../../../tests/helpers/fake-db.js'
import {
  ORG_A, ORG_B, LOC_1, LOC_2, LOC_X, PLAN_1, PLAN_B, admin, person, planRow, versionRow, jsonReq,
} from '../../../../../tests/helpers/incentive-routes.js'

// Made-up ids and round numbers.
const figures = (plan) => Object.fromEntries(plan.location_ids.map((l) => [l, { qualifying: 20 }]))

function setup(user, { results = [] } = {}) {
  const db = createFakeDb({
    tables: {
      incentive_plans: [
        planRow({ starts_on: '2027-01-01' }),
        planRow({ id: PLAN_B, organization_id: ORG_B, location_ids: [LOC_X], starts_on: '2027-01-01' }),
      ],
      incentive_plan_versions: [versionRow({ effective_from: '2027-01-01' })],
      incentive_inputs: [],
      incentive_month_results: results,
      incentive_quarter_results: [],
      locations: [LOC_1, LOC_2, LOC_X].map((id) => ({ id, timezone: 'UTC' })),
    },
    rpc: {
      lock_incentive_period: ({ p_rows }) => p_rows.length,
      reopen_incentive_period: ({ p_plan_ids }) => p_plan_ids.length,
    },
  })
  createServerClient.mockReturnValue(db)
  getCurrentUser.mockResolvedValue(user)
  return db
}
const post = (body) => POST(jsonReq('/api/incentive-plans/locks', body), { params: Promise.resolve({}) })
const JANUARY = { organization_id: ORG_A, kind: 'month', period: '2027-01', action: 'lock' }

beforeEach(() => {
  vi.clearAllMocks()
  resetLocationZoneCache()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-01T10:00:00Z') })
  monthSnapshot.mockImplementation(async (_db, plan, month) => ({
    month, figures: figures(plan), kpis: {}, tierReached: 1, paidTier: 0, lockedSupplement: 0,
    pay: { lines: [], total: 1000 }, missing: [],
  }))
})
afterEach(() => vi.useRealTimers())

describe('POST /api/incentive-plans/locks', () => {
  it('locks a month for an organisation admin and answers the count', async () => {
    const db = setup(admin())
    const res = await post(JANUARY)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { count: 1 } })
    const call = db.calls.find((c) => c.rpc === 'lock_incentive_period')
    expect(call.args.p_rows.map((r) => r.plan_id)).toEqual([PLAN_1])
  })

  it('404 for an owner of every studio who is not an organisation admin, and for another organisation\'s admin', async () => {
    const db = setup(person({ rolesByLocation: { [LOC_1]: 'owner', [LOC_2]: 'owner' } }))
    expect((await post(JANUARY)).status).toBe(404)
    setup(admin({ orgAdminOrgIds: [ORG_B] }))
    expect((await post(JANUARY)).status).toBe(404)
    expect(db.calls.some((c) => c.rpc)).toBe(false)
  })

  it('an admin of one organisation never locks another\'s plans', async () => {
    const db = setup(admin({ orgAdminOrgIds: [ORG_A, ORG_B] }))
    await post(JANUARY)
    expect(db.calls.find((c) => c.rpc === 'lock_incentive_period').args.p_rows.map((r) => r.plan_id)).toEqual([PLAN_1])
  })

  it('checks access before the body: a non-admin gets 404 even for a malformed body', async () => {
    setup(person({ rolesByLocation: { [LOC_1]: 'owner', [LOC_2]: 'owner' } }))
    expect((await post({ ...JANUARY, period: 'nonsense', action: 'delete' })).status).toBe(404)
    setup(admin())
    expect((await post({ kind: 'month', period: '2027-01', action: 'lock' })).status).toBe(404)
  })

  it('an unknown database error is a plain 500 that says nothing of the database', async () => {
    const db = setup(admin())
    db.rpc = async () => ({ data: null, error: { message: 'relation "secret_internal_table" does not exist' } })
    const res = await post(JANUARY)
    expect(res.status).toBe(500)
    const text = await res.text()
    expect(text).not.toContain('secret_internal_table')
    expect(JSON.parse(text)).toEqual({ success: false, error: 'Something went wrong. Try again.' })
  })

  it('answers the missing figures', async () => {
    monthSnapshot.mockImplementation(async (_db, plan, month) => ({
      month, figures: figures(plan), kpis: {}, tierReached: null, paidTier: 0, lockedSupplement: 0,
      pay: { lines: [], total: 1000 }, missing: [{ kind: 'month_figure', location_id: LOC_2, measure: 'qualifying' }],
    }))
    setup(admin())
    const res = await post(JANUARY)
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({
      success: false, error: 'Enter the missing figures first',
      missing: [{ plan_id: PLAN_1, kind: 'month_figure', location_id: LOC_2, measure: 'qualifying' }],
    })
  })

  it('400 for a period of the wrong shape', async () => {
    setup(admin())
    expect((await post({ ...JANUARY, period: '2027-Q1' })).status).toBe(400)
    expect((await post({ ...JANUARY, kind: 'quarter', period: '2027-01' })).status).toBe(400)
    expect((await post({ ...JANUARY, action: 'delete' })).status).toBe(400)
  })

  it('reopens with a reason; without one, 422', async () => {
    const locked = { id: randomUUID(), plan_id: PLAN_1, month: '2027-01-01', status: 'locked', tier: 1, figures: {} }
    setup(admin(), { results: [locked] })
    const noReason = await post({ ...JANUARY, action: 'reopen' })
    expect(noReason.status).toBe(422)
    expect((await noReason.json()).error).toBe('Say why it is reopened')
    const res = await post({ ...JANUARY, action: 'reopen', reason: 'Example reason' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { count: 1 } })
  })
})
