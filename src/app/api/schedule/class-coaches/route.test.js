// CLASSCOACH.1 — GET /api/schedule/class-coaches: the gate and the query contract.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn(() => ({ tag: 'db' })) }))
vi.mock('@/lib/auth', async (importOriginal) => {
  const real = await importOriginal()
  return { ...real, getCurrentUser: vi.fn() }
})
vi.mock('@/lib/class-coach-preview-data', () => ({ loadClassCoachPreview: vi.fn() }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

const { getCurrentUser } = await import('@/lib/auth')
const { loadClassCoachPreview } = await import('@/lib/class-coach-preview-data')
const { GET } = await import('./route.js')

const LOC = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const DATA = { week_start: '2027-01-11', week_end: '2027-01-17', classes: [], summary: { total: 0 } }
const req = (params) => ({ url: `http://test/api/schedule/class-coaches?${new URLSearchParams(params)}` })
const as = (rolesByLocation) => ({
  id: 'u1', role: Object.values(rolesByLocation)[0], profileRole: 'staff', rolesByLocation,
  locations: Object.keys(rolesByLocation).map((id) => ({ id })),
})
const ok = { location_id: LOC, start_date: '2027-01-14' }

beforeEach(() => {
  getCurrentUser.mockReset()
  loadClassCoachPreview.mockReset().mockResolvedValue({ data: DATA, error: null })
})

describe('GET /api/schedule/class-coaches', () => {
  it.each([
    ['nobody signed in', null, 401],
    ['a coach here who manages another studio', { [LOC]: 'staff', [OTHER]: 'manager' }, 403],
    ['a manager of another studio only', { [OTHER]: 'manager' }, 403],
  ])('%s is refused and nothing is read', async (_label, roles, status) => {
    getCurrentUser.mockResolvedValue(roles && as(roles))
    expect((await GET(req(ok))).status).toBe(status)
    expect(loadClassCoachPreview).not.toHaveBeenCalled()
  })

  it('400 on a bad studio or an impossible date', async () => {
    getCurrentUser.mockResolvedValue(as({ [LOC]: 'manager' }))
    for (const p of [{ ...ok, location_id: 'nope' }, { location_id: LOC }, { ...ok, start_date: '2027-02-30' }]) {
      expect((await GET(req(p))).status, JSON.stringify(p)).toBe(400)
    }
    expect(loadClassCoachPreview).not.toHaveBeenCalled()
  })

  it('answers a manager with the Monday-to-Sunday week holding the date', async () => {
    getCurrentUser.mockResolvedValue(as({ [LOC]: 'manager' }))
    const res = await GET(req(ok))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: DATA })
    expect(loadClassCoachPreview).toHaveBeenCalledWith({ tag: 'db' }, { locationId: LOC, weekStart: '2027-01-11' })
  })

  it('500 without the database message when the read fails', async () => {
    getCurrentUser.mockResolvedValue(as({ [LOC]: 'manager' }))
    loadClassCoachPreview.mockResolvedValue({ data: null, error: { message: 'secret detail' } })
    const res = await GET(req(ok))
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('secret detail')
  })
})
