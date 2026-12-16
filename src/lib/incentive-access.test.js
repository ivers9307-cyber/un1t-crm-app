import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import {
  canManagePlans, canSeePlan, planState, visiblePlansQuery, endPlansForContractor,
} from './incentive-access.js'

const ORG_A = '00000000-0000-4000-8000-0000000000a1'
const ORG_B = '00000000-0000-4000-8000-0000000000b1'
const LOC_1 = '00000000-0000-4000-8000-000000000011'
const LOC_2 = '00000000-0000-4000-8000-000000000012'
const LOC_X = '00000000-0000-4000-8000-0000000000b2'
const ME = '00000000-0000-4000-8000-000000000101'
const OTHER = '00000000-0000-4000-8000-000000000102'
const THIRD = '00000000-0000-4000-8000-000000000103'

const LOCATIONS = [
  { id: LOC_1, organization_id: ORG_A },
  { id: LOC_2, organization_id: ORG_A },
]

function person(over = {}) {
  return {
    id: ME,
    isMaster: false,
    profileRole: 'staff',
    role: 'staff',
    employment_type: 'fte',
    orgAdminOrgIds: [],
    locations: LOCATIONS,
    rolesByLocation: { [LOC_1]: 'staff', [LOC_2]: 'staff' },
    activeLocation: LOCATIONS[0],
    ...over,
  }
}

const plan = (over = {}) => ({
  id: 'p1', organization_id: ORG_A, profile_id: OTHER, location_ids: [LOC_1], status: 'active', ...over,
})

describe('canManagePlans', () => {
  it('is organisation admins only', () => {
    expect(canManagePlans(person({ orgAdminOrgIds: [ORG_A] }), ORG_A)).toBe(true)
    expect(canManagePlans(person({ orgAdminOrgIds: [ORG_A] }), ORG_B)).toBe(false)
    expect(canManagePlans(person({ rolesByLocation: { [LOC_1]: 'owner' } }), ORG_A)).toBe(false)
    expect(canManagePlans(null, ORG_A)).toBe(false)
  })
})

const TODAY = '2026-12-15'

describe('canSeePlan', () => {
  it('lets an org admin see every plan of the organisation, not another', () => {
    const admin = person({ orgAdminOrgIds: [ORG_A] })
    expect(canSeePlan(admin, plan({ location_ids: [LOC_1, LOC_2] }), TODAY)).toBe(true)
    expect(canSeePlan(admin, plan({ organization_id: ORG_B }), TODAY)).toBe(false)
  })

  it('lets an owner at every covered studio see the plan', () => {
    const owner = person({ rolesByLocation: { [LOC_1]: 'owner', [LOC_2]: 'owner' } })
    expect(canSeePlan(owner, plan({ location_ids: [LOC_1, LOC_2] }), TODAY)).toBe(true)
  })

  it('refuses an owner at one studio and a head coach at the other', () => {
    const mixed = person({ rolesByLocation: { [LOC_1]: 'owner', [LOC_2]: 'head_coach' } })
    expect(canSeePlan(mixed, plan({ location_ids: [LOC_1, LOC_2] }), TODAY)).toBe(false)
  })

  it('judges each studio, never the active studio role', () => {
    const mixed = person({ role: 'owner', rolesByLocation: { [LOC_1]: 'owner', [LOC_2]: 'staff' } })
    expect(canSeePlan(mixed, plan({ location_ids: [LOC_2] }), TODAY)).toBe(false)
  })

  it('refuses an owner of a studio they do not belong to, and a plan with no studios', () => {
    const owner = person({ rolesByLocation: { [LOC_1]: 'owner' } })
    expect(canSeePlan(owner, plan({ location_ids: [LOC_X] }), TODAY)).toBe(false)
    expect(canSeePlan(owner, plan({ location_ids: [] }), TODAY)).toBe(false)
  })

  it('lets a staff member see only their own active plan', () => {
    const me = person()
    expect(canSeePlan(me, plan({ profile_id: ME }), TODAY)).toBe(true)
    expect(canSeePlan(me, plan({ profile_id: OTHER }), TODAY)).toBe(false)
    expect(canSeePlan(me, plan({ profile_id: ME, status: 'ended' }), TODAY)).toBe(false)
  })

  it('shows a contractor nothing, even their own plan', () => {
    const contractor = person({ employment_type: 'contractor' })
    expect(canSeePlan(contractor, plan({ profile_id: ME }), TODAY)).toBe(false)
  })

  it('treats a missing user or plan as no', () => {
    expect(canSeePlan(null, plan(), TODAY)).toBe(false)
    expect(canSeePlan(person(), null, TODAY)).toBe(false)
  })
})

describe('planState', () => {
  it('is ended by status or by a past ends_on, ending up to and including the last day, else active', () => {
    expect(planState({ status: 'ended', ends_on: null }, TODAY)).toBe('ended')
    expect(planState({ status: 'active', ends_on: '2026-12-14' }, TODAY)).toBe('ended')
    expect(planState({ status: 'active', ends_on: TODAY }, TODAY)).toBe('ending')
    expect(planState({ status: 'active', ends_on: '2026-12-16' }, TODAY)).toBe('ending')
    expect(planState({ status: 'active', ends_on: null }, TODAY)).toBe('active')
  })
})

describe('canSeePlan and a future end date', () => {
  const me = person()
  it('lets the holder see a plan that ends tomorrow or today, not one that ended yesterday', () => {
    expect(canSeePlan(me, plan({ profile_id: ME, ends_on: '2026-12-16' }), TODAY)).toBe(true)
    expect(canSeePlan(me, plan({ profile_id: ME, ends_on: TODAY }), TODAY)).toBe(true)
    expect(canSeePlan(me, plan({ profile_id: ME, ends_on: '2026-12-14' }), TODAY)).toBe(false)
  })
  it('lets an admin and an owner see both', () => {
    const admin = person({ orgAdminOrgIds: [ORG_A] })
    const owner = person({ rolesByLocation: { [LOC_1]: 'owner', [LOC_2]: 'owner' } })
    for (const ends_on of ['2026-12-16', '2026-12-14']) {
      expect(canSeePlan(admin, plan({ profile_id: ME, ends_on }), TODAY)).toBe(true)
      expect(canSeePlan(owner, plan({ profile_id: ME, ends_on }), TODAY)).toBe(true)
    }
  })
  it('refuses the holder when no day is given (fails closed)', () => {
    expect(canSeePlan(me, plan({ profile_id: ME, ends_on: '2026-12-16' }))).toBe(false)
  })
})

describe('visiblePlansQuery', () => {
  const rows = () => [
    plan({ id: 'p1', profile_id: ME }),
    plan({ id: 'p2', profile_id: OTHER, location_ids: [LOC_1, LOC_2] }),
    plan({ id: 'p3', profile_id: THIRD }),
    plan({ id: 'p4', organization_id: ORG_B, profile_id: ME, location_ids: [LOC_X] }),
  ]
  const dbWith = () => createFakeDb({ tables: { incentive_plans: rows() } })
  const ids = (list) => list.map((p) => p.id).sort()

  it('gives an admin every plan of their organisation and never another', async () => {
    const out = await visiblePlansQuery(dbWith(), person({ orgAdminOrgIds: [ORG_A] }))
    expect(ids(out)).toEqual(['p1', 'p2', 'p3'])
  })

  it('gives an owner at both studios plans they cover', async () => {
    const owner = person({ id: THIRD, rolesByLocation: { [LOC_1]: 'owner', [LOC_2]: 'owner' } })
    expect(ids(await visiblePlansQuery(dbWith(), owner))).toEqual(['p1', 'p2', 'p3'])
  })

  it('gives staff their own plan only', async () => {
    expect(ids(await visiblePlansQuery(dbWith(), person()))).toEqual(['p1'])
  })

  it('judges a holder\'s plan by the studio\'s own day: a passed end date hides it, a future one does not', async () => {
    const db = createFakeDb({
      tables: {
        locations: [{ id: LOC_1, timezone: 'UTC' }],
        incentive_plans: [
          plan({ id: 'p1', profile_id: ME, ends_on: '2999-12-31' }),
          plan({ id: 'p5', profile_id: ME, ends_on: '2000-01-01' }),
        ],
      },
    })
    expect(ids(await visiblePlansQuery(db, person()))).toEqual(['p1'])
    expect(ids(await visiblePlansQuery(db, person({ orgAdminOrgIds: [ORG_A] })))).toEqual(['p1', 'p5'])
  })

  it('gives a contractor nothing', async () => {
    expect(await visiblePlansQuery(dbWith(), person({ employment_type: 'contractor' }))).toEqual([])
  })

  it('reads only the caller organisations in the query itself', async () => {
    const db = dbWith()
    await visiblePlansQuery(db, person())
    const call = db.calls.find((c) => c.table === 'incentive_plans')
    expect(JSON.stringify(call.filters)).toContain(ORG_A)
    expect(JSON.stringify(call.filters)).not.toContain(ORG_B)
  })

  it('throws when the read fails', async () => {
    const db = createFakeDb({
      tables: { incentive_plans: [] },
      errors: { incentive_plans: { select: { message: 'boom' } } },
    })
    await expect(visiblePlansQuery(db, person())).rejects.toThrow()
  })

  it('pages past 1,000 rows', async () => {
    const many = Array.from({ length: 1500 }, (_, i) => plan({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, profile_id: ME,
    }))
    const db = createFakeDb({ tables: { incentive_plans: many } })
    expect((await visiblePlansQuery(db, person())).length).toBe(1500)
  })
})

describe('endPlansForContractor', () => {
  it('ends the active plan of the person and leaves others alone', async () => {
    const db = createFakeDb({ tables: { incentive_plans: [
      { ...plan({ id: 'a', profile_id: ME }), ends_on: null },
      { ...plan({ id: 'b', profile_id: OTHER }), ends_on: null },
      { ...plan({ id: 'c', profile_id: ME, status: 'ended' }), ends_on: '2026-01-31' },
    ] } })
    const n = await endPlansForContractor(db, ME, '2026-12-15')
    expect(n).toBe(1)
    const byId = Object.fromEntries(db.tables.incentive_plans.map((r) => [r.id, r]))
    expect(byId.a).toMatchObject({ status: 'ended', ends_on: '2026-12-15' })
    expect(byId.b.status).toBe('active')
    expect(byId.c.ends_on).toBe('2026-01-31')
  })

  it('stamps updated_at, and a plan not yet started ends on its start day', async () => {
    const db = createFakeDb({ tables: { incentive_plans: [
      { ...plan({ id: 'a', profile_id: ME }), starts_on: '2027-02-01', ends_on: null },
      { ...plan({ id: 'b', profile_id: ME }), starts_on: '2026-01-01', ends_on: null },
    ] } })
    await endPlansForContractor(db, ME, '2026-12-15')
    const byId = Object.fromEntries(db.tables.incentive_plans.map((r) => [r.id, r]))
    expect(byId.a.ends_on).toBe('2027-02-01')
    expect(byId.b.ends_on).toBe('2026-12-15')
    expect(byId.a.updated_at).toBeTruthy()
    expect(byId.b.updated_at).toBeTruthy()
  })

  it('returns 0 when there is nothing to end', async () => {
    const db = createFakeDb({ tables: { incentive_plans: [] } })
    expect(await endPlansForContractor(db, ME, '2026-12-15')).toBe(0)
  })

  it('throws when the write fails', async () => {
    const db = createFakeDb({
      tables: { incentive_plans: [{ ...plan({ profile_id: ME }), ends_on: null }] },
      errors: { incentive_plans: { update: { message: 'boom' } } },
    })
    await expect(endPlansForContractor(db, ME, '2026-12-15')).rejects.toThrow()
  })
})
