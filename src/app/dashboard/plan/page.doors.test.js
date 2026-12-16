// INCPLAN.1 — the page doors: a plan the caller may not see is the normal not-found; the settings
// page sends a non-admin home and never reads a plan.
import { describe, it, expect, vi, beforeEach } from 'vitest'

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
vi.mock('@/lib/incentive-access', () => ({ canSeePlan: (...a) => canSeePlan(...a), visiblePlansQuery: (...a) => visiblePlansQuery(...a) }))
const loadPlanDetail = vi.fn()
vi.mock('@/lib/incentive-plan-detail', () => ({ loadPlanDetail: (...a) => loadPlanDetail(...a), loadPlanList: vi.fn(async () => []) }))
vi.mock('@/components/incentives/PlanView', () => ({ default: () => null }))
vi.mock('@/components/incentives/IncentivePlansAdmin', () => ({ default: () => null }))

const ID = '11111111-1111-4111-8111-111111111111'
const plansTable = (data) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data, error: null }) }) }) })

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

describe('settings/incentive-plans page', () => {
  it('redirects a non-admin and never reads plans', async () => {
    getCurrentUser.mockResolvedValue({ id: 'u1', role: 'staff', orgAdminOrgIds: [] })
    const { default: Page } = await import('../../settings/incentive-plans/page.js')
    await expect(Page()).rejects.toThrow('REDIRECT:/')
    expect(visiblePlansQuery).not.toHaveBeenCalled()
    expect(from).not.toHaveBeenCalled()
  })
})
