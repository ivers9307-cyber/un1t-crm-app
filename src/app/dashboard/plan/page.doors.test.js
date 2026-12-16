// @vitest-environment jsdom
// INCPLAN.1 — the page doors: a plan the caller may not see is the normal not-found; the settings
// page sends a non-admin home and never reads a plan.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'

const notFound = vi.fn(() => { throw new Error('NOT_FOUND') })
const redirect = vi.fn((to) => { throw new Error(`REDIRECT:${to}`) })
vi.mock('next/navigation', () => ({ notFound: (...a) => notFound(...a), redirect: (...a) => redirect(...a) }))
vi.mock('next/link', () => ({ default: () => null }))
const getCurrentUser = vi.fn()
vi.mock('@/lib/auth', () => ({ getCurrentUser: (...a) => getCurrentUser(...a) }))
const from = vi.fn()
vi.mock('@/lib/supabase', () => ({ createServerClient: () => ({ from }) }))
const canSeePlan = vi.fn()
const visiblePlansQuery = vi.fn(async () => [])
const canManagePlans = vi.fn(() => false)
vi.mock('@/lib/incentive-access', () => ({ canSeePlan: (...a) => canSeePlan(...a), canManagePlans: (...a) => canManagePlans(...a), visiblePlansQuery: (...a) => visiblePlansQuery(...a) }))
const loadPlanDetail = vi.fn()
vi.mock('@/lib/incentive-plan-detail', () => ({ loadPlanDetail: (...a) => loadPlanDetail(...a), loadPlanList: vi.fn(async () => []) }))
const PlanView = vi.fn(() => null)
vi.mock('@/components/incentives/PlanView', () => ({ default: (...a) => PlanView(...a) }))
vi.mock('@/components/incentives/IncentivePlansAdmin', () => ({ default: () => null }))

const ID = '11111111-1111-4111-8111-111111111111'
const plansTable = (data) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data, error: null }) }) }) })

afterEach(cleanup)
beforeEach(() => { vi.clearAllMocks(); getCurrentUser.mockResolvedValue({ id: 'u1' }) })

describe('plan/[id] page', () => {
  it('is not-found when the caller may not see the plan', async () => {
    from.mockReturnValue(plansTable({ id: ID, location_ids: [] }))
    canSeePlan.mockReturnValue(false)
    const { default: Page } = await import('./[id]/page.js')
    await expect(Page({ params: Promise.resolve({ id: ID }) })).rejects.toThrow('NOT_FOUND')
    expect(loadPlanDetail).not.toHaveBeenCalled()
  })
  it('is not-found when the plan is missing', async () => {
    from.mockReturnValue(plansTable(null))
    const { default: Page } = await import('./[id]/page.js')
    await expect(Page({ params: Promise.resolve({ id: ID }) })).rejects.toThrow('NOT_FOUND')
    expect(loadPlanDetail).not.toHaveBeenCalled()
  })
})

// A query builder that answers `result` however it is chained.
const chain = (result) => {
  const q = {}
  for (const m of ['select', 'eq', 'in', 'is', 'order', 'range', 'limit']) q[m] = () => q
  q.maybeSingle = async () => result
  q.single = async () => result
  q.then = (res, rej) => Promise.resolve(result).then(res, rej)
  return q
}

describe('plan/[id] page entry panel (INCPLAN.2)', () => {
  const plan = { id: ID, organization_id: 'org-1', location_ids: ['loc-a'] }
  const tables = {
    incentive_plans: { data: plan, error: null },
    locations: { data: [{ id: 'loc-a', name: 'Studio A', timezone: 'UTC' }], error: null },
    profiles: { data: [{ id: 'u-9', full_name: 'Admin Example' }], error: null },
  }
  beforeEach(() => {
    from.mockImplementation((t) => chain(tables[t] ?? { data: [], error: null }))
    canSeePlan.mockReturnValue(true)
    loadPlanDetail.mockResolvedValue({ inputs: [{ kind: 'cleanliness', entered_by: 'u-9' }] })
  })

  it('an admin gets the entry panel with the names of who entered each figure', async () => {
    canManagePlans.mockReturnValue(true)
    const { default: Page } = await import('./[id]/page.js')
    const { render } = await import('@testing-library/react')
    render(await Page({ params: Promise.resolve({ id: ID }) }))
    expect(PlanView).toHaveBeenCalled()
    expect(PlanView.mock.calls[0][0]).toMatchObject({ canManage: true, names: { 'u-9': 'Admin Example' }, zone: 'UTC', today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
    expect(canManagePlans).toHaveBeenCalledWith(expect.anything(), 'org-1')
  })

  it('anyone else gets no entry panel and no names are read', async () => {
    canManagePlans.mockReturnValue(false)
    const { default: Page } = await import('./[id]/page.js')
    const { render } = await import('@testing-library/react')
    render(await Page({ params: Promise.resolve({ id: ID }) }))
    expect(PlanView.mock.calls[0][0]).toMatchObject({ canManage: false, names: {} })
    expect(from).not.toHaveBeenCalledWith('profiles')
  })
})

describe('settings/incentive-plans page', () => {
  it('redirects a non-admin and never reads plans', async () => {
    getCurrentUser.mockResolvedValue({ id: 'u1', role: 'staff', orgAdminOrgIds: [] })
    const { default: Page } = await import('../../settings/incentive-plans/page.js')
    await expect(Page()).rejects.toThrow('REDIRECT:/')
    expect(visiblePlansQuery).not.toHaveBeenCalled()
    expect(from).not.toHaveBeenCalled()
  })
})
