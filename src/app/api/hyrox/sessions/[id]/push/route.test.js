// HYROX-TC — POST /api/hyrox/sessions/[id]/push through the real withAuth
// wrapper: approvals_hyrox_sessions at the session's studio, else 404.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../../tests/helpers/fake-db.js'
import { person, LOC_A, LOC_B } from '../../../../../../../tests/helpers/role-sweep-callers.js'

vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn() }))

// createFakeDb does not know tv_scheduled_content until mig 879 is in the schema
// snapshot, so the stamp is mocked (tv-schedule.test.js covers it).
vi.mock('@/lib/tv-schedule', async (importOriginal) => ({ ...(await importOriginal()), stampTodayOverridden: vi.fn(async () => {}) }))
vi.mock('@/lib/tv-board-zone', () => ({ boardZoneForLocation: vi.fn(async () => 'Asia/Dubai') }))
vi.mock('@/lib/screen-doorbell', () => ({ ringScreensForDisplay: vi.fn(async () => {}) }))

const { getCurrentUser } = await import('@/lib/auth')
const { stampTodayOverridden } = await import('@/lib/tv-schedule')
const { createServerClient } = await import('@/lib/supabase')
const { ringScreensForDisplay } = await import('@/lib/screen-doorbell')
const { POST } = await import('./route.js')

const S_A = '5e000000-0000-4000-8000-000000000001'
const S_B = '5e000000-0000-4000-8000-000000000002'
const TV = '7f000000-0000-4000-8000-000000000001'
let db
const build = (errors = {}) => createFakeDb({
  tables: {
    hyrox_sessions: [{ id: S_A, location_id: LOC_A, status: 'approved' }, { id: S_B, location_id: LOC_B, status: 'approved' }],
    locations: [{ id: LOC_A, settings: {} }, { id: LOC_B, settings: {} }],
    tv_displays: [{ id: TV, location_id: LOC_A, active: true }],
    tv_content: [],
  },
  errors,
})
const post = (id = S_A) => POST(new Request(`http://localhost/api/hyrox/sessions/${id}/push`, { method: 'POST' }), { params: Promise.resolve({ id }) })
const coach = (on = true) => person({ [LOC_A]: { role: 'staff', permissions: { approvals_hyrox_sessions: on } } }, LOC_A)

beforeEach(() => {
  vi.clearAllMocks()
  db = build()
  createServerClient.mockReturnValue(db)
})

describe('POST /api/hyrox/sessions/[id]/push', () => {
  it('401 signed out', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await post()).status).toBe(401)
  })

  it('404 without the approval permission at the studio, nothing pushed', async () => {
    getCurrentUser.mockResolvedValue(coach(false))
    expect((await post()).status).toBe(404)
    expect(db.tables.tv_content).toEqual([])
  })

  it('404 for a session at another studio', async () => {
    getCurrentUser.mockResolvedValue(coach())
    expect((await post(S_B)).status).toBe(404)
    expect(db.tables.tv_content).toEqual([])
  })

  it('pushes the board to the studio\'s active TV', async () => {
    getCurrentUser.mockResolvedValue(coach())
    const res = await post()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { pushed: 1 } })
    expect(db.tables.tv_content).toMatchObject([{ tv_display_id: TV, source_ref: S_A, triggered_by: 'manual:user-1' }])
  })

  it('a manual push stamps today\'s dated row on each target TV, with the studio\'s date', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-01T23:30:00Z'))
    try {
      const TV2 = '7f000000-0000-4000-8000-000000000002'
      db.tables.tv_displays.push({ id: TV2, location_id: LOC_A, active: true })
      getCurrentUser.mockResolvedValue(coach())
      expect((await post()).status).toBe(200)
      expect(stampTodayOverridden).toHaveBeenCalledTimes(2)
      expect(stampTodayOverridden).toHaveBeenCalledWith(db, TV, '2026-12-02')
      expect(stampTodayOverridden).toHaveBeenCalledWith(db, TV2, '2026-12-02')
    } finally { vi.useRealTimers() }
  })

  it('a failed stamp does not fail the push', async () => {
    stampTodayOverridden.mockRejectedValue(new Error('down'))
    getCurrentUser.mockResolvedValue(coach())
    const res = await post()
    expect(res.status).toBe(200)
    expect((await res.json()).success).toBe(true)
  })

  it('a refused or failed push stamps nothing', async () => {
    getCurrentUser.mockResolvedValue(coach(false))
    expect((await post()).status).toBe(404)
    getCurrentUser.mockResolvedValue(coach())
    createServerClient.mockReturnValue(build({ tv_content: { upsert: { message: 'x' } } }))
    expect((await post()).status).toBe(400)
    expect(stampTodayOverridden).not.toHaveBeenCalled()
  })

  it('rings the screens once per target TV after a successful push', async () => {
    const TV2 = '7f000000-0000-4000-8000-000000000002'
    db.tables.tv_displays.push({ id: TV2, location_id: LOC_A, active: true })
    getCurrentUser.mockResolvedValue(coach())
    expect((await post()).status).toBe(200)
    expect(ringScreensForDisplay.mock.calls).toEqual([[db, TV], [db, TV2]])
  })

  it('a ring that throws does not change the response', async () => {
    ringScreensForDisplay.mockRejectedValue(new Error('bell down'))
    getCurrentUser.mockResolvedValue(coach())
    const res = await post()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { pushed: 1 } })
  })

  it('a refused or failed push rings nothing', async () => {
    getCurrentUser.mockResolvedValue(coach(false))
    expect((await post()).status).toBe(404)
    getCurrentUser.mockResolvedValue(coach())
    createServerClient.mockReturnValue(build({ tv_content: { upsert: { message: 'x' } } }))
    expect((await post()).status).toBe(400)
    expect(ringScreensForDisplay).not.toHaveBeenCalled()
  })

  it('a failed write is a 400 without the database text', async () => {
    getCurrentUser.mockResolvedValue(coach())
    createServerClient.mockReturnValue(build({ tv_content: { upsert: { message: 'secret detail' } } }))
    const res = await post()
    expect(res.status).toBe(400)
    expect(JSON.stringify(await res.json())).not.toContain('secret detail')
  })
})
