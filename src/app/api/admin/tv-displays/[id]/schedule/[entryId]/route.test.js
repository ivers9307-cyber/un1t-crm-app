// TVDATE.1 — DELETE /api/admin/tv-displays/[id]/schedule/[entryId]. makeFakeDb
// (not createFakeDb): tv_scheduled_content is not in the schema snapshot until
// mig 879 is applied.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {} }),
  headers: async () => ({ get: () => null }),
}))
let db
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/screen-doorbell', () => ({ ringScreensForDisplay: vi.fn(async () => 1) }))
vi.mock('@/lib/tv-board-zone', () => ({ boardZoneForLocation: vi.fn(async () => 'Asia/Dubai') }))

import { DELETE } from './route.js'
import { getCurrentUser } from '@/lib/auth'
import { ringScreensForDisplay } from '@/lib/screen-doorbell'
import {
  OWNER_A, STAFF_A, LOC_B, TV_ID,
  makeFakeDb, writesOf, jsonRequest, display,
} from '@/lib/tv-admin.test-helpers.js'

const ENTRY_ID = 'a1000000-0000-4000-8000-0000000000a1'
const TODAY = '2026-12-02'

const del = (entryId = ENTRY_ID, id = TV_ID) => DELETE(
  jsonRequest(`/api/admin/tv-displays/${id}/schedule/${entryId}`, 'DELETE'),
  { params: Promise.resolve({ id, entryId }) },
)

function scheduleDb({ tv = display(), deleted = [{ id: ENTRY_ID, show_on: '2026-12-05' }], error = null } = {}) {
  return makeFakeDb((call) => {
    if (call.table === 'tv_displays') return { data: tv, error: null }
    if (call.op === 'delete') return { data: error ? null : deleted, error }
    return { data: null, error: null }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-01T23:30:00Z'))
  getCurrentUser.mockResolvedValue(OWNER_A)
  ringScreensForDisplay.mockImplementation(async () => 1)
  db = scheduleDb()
})

afterEach(() => { vi.useRealTimers() })

describe('DELETE /schedule/[entryId]', () => {
  it('401 signed out, 403 for plain staff, 404 for another studio\'s TV; nothing deleted', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await del()).status).toBe(401)
    getCurrentUser.mockResolvedValue(STAFF_A)
    expect((await del()).status).toBe(403)
    getCurrentUser.mockResolvedValue(OWNER_A)
    db = scheduleDb({ tv: display({ location_id: LOC_B }) })
    expect((await del()).status).toBe(404)
    expect(writesOf(db)).toEqual([])
  })

  it('deletes the entry, scoped by its id AND this TV', async () => {
    const res = await del()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true })
    const [w] = writesOf(db)
    expect(w).toMatchObject({ table: 'tv_scheduled_content', op: 'delete', filters: [['eq', 'id', ENTRY_ID], ['eq', 'tv_display_id', TV_ID]] })
    expect(ringScreensForDisplay).not.toHaveBeenCalled()
  })

  it('an entry of another TV (no row matched) answers 404 and rings nothing', async () => {
    db = scheduleDb({ deleted: [] })
    expect((await del()).status).toBe(404)
    expect(ringScreensForDisplay).not.toHaveBeenCalled()
  })

  it('a malformed entry id answers 404 without touching the table', async () => {
    expect((await del('not-a-uuid')).status).toBe(404)
    expect(writesOf(db)).toEqual([])
  })

  it('deleting today\'s entry rings the screens', async () => {
    db = scheduleDb({ deleted: [{ id: ENTRY_ID, show_on: TODAY }] })
    expect((await del()).status).toBe(200)
    expect(ringScreensForDisplay).toHaveBeenCalledWith(db, TV_ID)
  })

  it('a failed delete is a fixed 500', async () => {
    db = scheduleDb({ error: { message: 'permission denied' } })
    const res = await del()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ success: false, error: 'Could not remove the scheduled image.' })
  })
})
