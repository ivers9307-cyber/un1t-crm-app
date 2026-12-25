// INCPLAN.3 — the phone's plan screens read through api(): the list and one plan. A 404 is "not
// available" (null), never an error; the server already redacts the plan for the person reading it.
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('./api', () => ({ api: vi.fn() }))

import { api } from './api'
import { listPlans, getPlan, planTileLabel, planStudios, knownToHaveNoPlans, notePlanList, planTileFor, shownPlanLabel } from './incentive-plans-api'

const PLAN = '00000000-0000-4000-8000-000000000901'
const ME = '00000000-0000-4000-8000-000000000101'
const SOMEONE = '00000000-0000-4000-8000-000000000102'
const LOC = '0a000000-0000-4000-8000-000000000001'
const OTHER = '0a000000-0000-4000-8000-000000000002'

beforeEach(() => {
  vi.clearAllMocks()
  api.mockResolvedValue({ success: true, data: [] })
})

describe('listPlans', () => {
  it('GET /api/incentive-plans through api()', async () => {
    const rows = [{ id: PLAN, profile_id: ME, person_name: 'Sam Example', paid_tier: 1 }]
    api.mockResolvedValue({ success: true, data: rows })
    expect(await listPlans()).toEqual(rows)
    expect(api).toHaveBeenCalledTimes(1)
    expect(api).toHaveBeenCalledWith('/api/incentive-plans')
  })

  it('an answer with no list is an empty list', async () => {
    api.mockResolvedValue({ success: true, data: null })
    expect(await listPlans()).toEqual([])
  })

  it('a failure throws the route\'s words', async () => {
    api.mockResolvedValue({ success: false, status: 500, error: 'Internal error' })
    await expect(listPlans()).rejects.toThrow('Internal error')
    api.mockResolvedValue({ success: false, transport: true, error: 'Network error: offline' })
    await expect(listPlans()).rejects.toMatchObject({ transport: true })
    api.mockResolvedValue({ success: false })
    await expect(listPlans()).rejects.toThrow('Could not load the plans')
  })
})

describe('getPlan', () => {
  it('GET /api/incentive-plans/[id] through api()', async () => {
    const detail = { plan: { id: PLAN }, pay: { total: 2000 } }
    api.mockResolvedValue({ success: true, data: detail })
    expect(await getPlan(PLAN)).toEqual(detail)
    expect(api).toHaveBeenCalledWith(`/api/incentive-plans/${PLAN}`)
  })

  it('encodes the id, so it can never add a path or a query', async () => {
    api.mockResolvedValue({ success: false, status: 404, error: 'Not found' })
    await getPlan('../locks?x=1')
    expect(api).toHaveBeenCalledWith('/api/incentive-plans/..%2Flocks%3Fx%3D1')
  })

  it('the server\'s 404 is null: not available', async () => {
    api.mockResolvedValue({ success: false, status: 404, error: 'Not found' })
    expect(await getPlan(PLAN)).toBeNull()
  })

  it('every other failure throws, with its status; a 404 that is not the server\'s is a failure', async () => {
    api.mockResolvedValue({ success: false, status: 500, error: 'Internal error' })
    await expect(getPlan(PLAN)).rejects.toMatchObject({ message: 'Internal error', status: 500 })
    api.mockResolvedValue({ success: false, transport: true, status: 404, error: 'Non-JSON response (404)' })
    await expect(getPlan(PLAN)).rejects.toThrow('Non-JSON response (404)')
    api.mockResolvedValue({ success: false })
    await expect(getPlan(PLAN)).rejects.toThrow('Could not load the plan')
  })
})

describe('planTileLabel', () => {
  it('no plans: no tile', () => {
    expect(planTileLabel([], ME)).toBeNull()
    expect(planTileLabel(null, ME)).toBeNull()
  })
  it('only the person\'s own plan: My plan', () => {
    expect(planTileLabel([{ id: PLAN, profile_id: ME }], ME)).toBe('My plan')
  })
  it('anyone else\'s plan in the list: Plans', () => {
    expect(planTileLabel([{ id: PLAN, profile_id: SOMEONE }], ME)).toBe('Plans')
    expect(planTileLabel([{ id: PLAN, profile_id: ME }, { id: 'x', profile_id: SOMEONE }], ME)).toBe('Plans')
    expect(planTileLabel([{ id: PLAN, profile_id: ME }], undefined)).toBe('Plans')
  })
})

describe('an empty plans list is remembered for the app run', () => {
  it('per person, and forgotten once there is a plan', () => {
    expect(knownToHaveNoPlans(ME)).toBe(false)
    notePlanList(ME, [])
    expect(knownToHaveNoPlans(ME)).toBe(true)
    expect(knownToHaveNoPlans(SOMEONE)).toBe(false)
    notePlanList(ME, [{ id: PLAN, profile_id: ME }])
    expect(knownToHaveNoPlans(ME)).toBe(false)
  })
  it('no person, nothing remembered; a failed read (no list) is not an empty one', () => {
    notePlanList(undefined, [])
    expect(knownToHaveNoPlans(undefined)).toBe(false)
    notePlanList(SOMEONE, null)
    expect(knownToHaveNoPlans(SOMEONE)).toBe(false)
  })
})

describe('the tile belongs to the person it was read for', () => {
  const C = '00000000-0000-4000-8000-000000000103'
  it('shown for person A; the profile switches in place to someone known to have no plan: no tile', () => {
    const tile = planTileFor([{ id: PLAN, profile_id: ME }], ME)
    expect(shownPlanLabel(tile, ME)).toBe('My plan')
    notePlanList(C, [])
    expect(knownToHaveNoPlans(C)).toBe(true)
    expect(shownPlanLabel(tile, C)).toBeNull()
    // Switching back shows A's tile again until A's list is read anew.
    expect(shownPlanLabel(tile, ME)).toBe('My plan')
  })
  it('no person or no plans: no tile', () => {
    expect(planTileFor([], ME)).toBeNull()
    expect(planTileFor([{ id: PLAN, profile_id: ME }], undefined)).toBeNull()
    expect(shownPlanLabel(null, ME)).toBeNull()
    expect(shownPlanLabel({ profileId: ME, label: 'My plan' }, undefined)).toBeNull()
  })
})

describe('planStudios', () => {
  it('the plan\'s studios in its order, named from the person\'s own studios', () => {
    const locations = [{ id: LOC, name: 'Studio One' }, { id: OTHER, name: 'Studio Two' }]
    expect(planStudios([OTHER, LOC], locations)).toEqual([{ id: OTHER, name: 'Studio Two' }, { id: LOC, name: 'Studio One' }])
  })
  it('a studio the person does not have is still listed, with a plain name', () => {
    expect(planStudios([LOC, OTHER], [{ id: LOC, name: 'Studio One' }])).toEqual([{ id: LOC, name: 'Studio One' }, { id: OTHER, name: 'Studio 2' }])
    expect(planStudios(null, null)).toEqual([])
  })
})
