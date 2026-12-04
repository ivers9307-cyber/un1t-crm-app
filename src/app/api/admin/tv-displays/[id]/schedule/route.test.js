// TVDATE.1 — GET/PUT /api/admin/tv-displays/[id]/schedule: the dated images
// queued for a TV. The database double is makeFakeDb (it records every query);
// createFakeDb would reject tv_scheduled_content until mig 879 is in the snapshot.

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

import { GET, PUT } from './route.js'
import { getCurrentUser } from '@/lib/auth'
import { ringScreensForDisplay } from '@/lib/screen-doorbell'
import {
  OWNER_A, STAFF_A, MOBILE_ONLY_A, LOC_A, LOC_B, TV_ID,
  makeFakeDb, writesOf, jsonRequest, paramsOf, display,
} from '@/lib/tv-admin.test-helpers.js'

const PHOTO = `${LOC_A}/1c000000-0000-4000-8000-000000000001.png`
const OTHER_PHOTO = `${LOC_A}/1c000000-0000-4000-8000-000000000002.png`
const ENTRY_ID = 'a1000000-0000-4000-8000-0000000000a1'
// 2026-12-01 23:30 UTC is already 2 Dec in Asia/Dubai: the studio's date, not the server's.
const TODAY = '2026-12-02'

const list = () => GET(new Request(`http://test.local/api/admin/tv-displays/${TV_ID}/schedule`), paramsOf(TV_ID))
const put = (body) => PUT(jsonRequest(`/api/admin/tv-displays/${TV_ID}/schedule`, 'PUT', body), paramsOf(TV_ID))
const row = (over = {}) => ({
  id: ENTRY_ID, tv_display_id: TV_ID, show_on: TODAY, source_ref: PHOTO, label: null,
  updated_at: '2026-12-01T23:30:00.000Z', overridden_at: null, ...over,
})

function scheduleDb({ tv = display(), rows = [], write } = {}) {
  return makeFakeDb((call) => {
    if (call.table === 'tv_displays') return { data: tv, error: null }
    if (call.table === 'tv_scheduled_content') {
      if (call.op === 'select') return { data: rows, error: null }
      return write ? write(call) : { data: row({ ...call.payload }), error: null }
    }
    return { data: null, error: null }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-01T23:30:00Z'))
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.example.test')
  getCurrentUser.mockResolvedValue(OWNER_A)
  ringScreensForDisplay.mockImplementation(async () => 1)
  db = scheduleDb()
})

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

describe('gate (GET and PUT)', () => {
  it('401 signed out, 403 for plain staff, 404 for another studio\'s TV; nothing written', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await list()).status).toBe(401)
    expect((await put({ show_on: TODAY, source_ref: PHOTO })).status).toBe(401)
    getCurrentUser.mockResolvedValue(STAFF_A)
    expect((await list()).status).toBe(403)
    expect((await put({ show_on: TODAY, source_ref: PHOTO })).status).toBe(403)
    getCurrentUser.mockResolvedValue(OWNER_A)
    db = scheduleDb({ tv: display({ location_id: LOC_B }) })
    expect((await list()).status).toBe(404)
    expect((await put({ show_on: TODAY, source_ref: PHOTO })).status).toBe(404)
    expect(writesOf(db)).toEqual([])
    expect(db.calls.filter((c) => c.table === 'tv_scheduled_content')).toEqual([])
  })

  it('the phone\'s mobile toggle alone passes', async () => {
    getCurrentUser.mockResolvedValue(MOBILE_ONLY_A)
    expect((await list()).status).toBe(200)
  })
})

describe('GET /schedule', () => {
  it('answers the studio\'s today and the TV\'s upcoming entries with image urls', async () => {
    db = scheduleDb({ rows: [row(), row({ id: 'a1000000-0000-4000-8000-0000000000a2', show_on: '2026-12-05', source_ref: OTHER_PHOTO, label: 'Sale', overridden_at: '2026-12-02T08:00:00.000Z' })] })
    const res = await list()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.today).toBe(TODAY)
    expect(body.data.entries).toEqual([
      { id: ENTRY_ID, show_on: TODAY, source_ref: PHOTO, label: null, image_url: `https://proj.example.test/storage/v1/object/public/tv-content/${PHOTO}`, overridden_at: null },
      expect.objectContaining({ show_on: '2026-12-05', label: 'Sale', overridden_at: '2026-12-02T08:00:00.000Z' }),
    ])
  })

  it('leaves out yesterday: asks for show_on >= today, in date order, at most 400', async () => {
    await list()
    const q = db.calls.find((c) => c.table === 'tv_scheduled_content')
    expect(q.filters).toEqual([['eq', 'tv_display_id', TV_ID], ['gte', 'show_on', TODAY]])
    expect(q.order).toEqual(['show_on', { ascending: true }])
    expect(q.limit).toBe(400)
  })

  it('a failed read is a fixed 500, never an empty schedule', async () => {
    db = makeFakeDb((call) => (call.table === 'tv_displays'
      ? { data: display(), error: null }
      : { data: null, error: { message: 'relation "x" does not exist' } }))
    const res = await list()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ success: false, error: 'Could not load the schedule' })
  })
})

describe('PUT /schedule', () => {
  it('stores the row stamped from the session and answers it', async () => {
    const res = await put({ show_on: '2026-12-05', source_ref: PHOTO, label: '  Sale  ' })
    expect(res.status).toBe(200)
    const [w] = writesOf(db)
    expect(w).toMatchObject({
      table: 'tv_scheduled_content', op: 'upsert', options: { onConflict: 'tv_display_id,show_on' },
      payload: {
        tv_display_id: TV_ID, show_on: '2026-12-05', source_ref: PHOTO, label: 'Sale',
        created_by: OWNER_A.id, overridden_at: null, updated_at: '2026-12-01T23:30:00.000Z',
      },
    })
    const body = await res.json()
    expect(body.data).toMatchObject({ id: ENTRY_ID, show_on: '2026-12-05', source_ref: PHOTO, image_url: `https://proj.example.test/storage/v1/object/public/tv-content/${PHOTO}` })
    expect(ringScreensForDisplay).not.toHaveBeenCalled()
  })

  it('twice for one date is one upsert on the (tv, date) key, carrying the second image', async () => {
    await put({ show_on: '2026-12-05', source_ref: PHOTO })
    await put({ show_on: '2026-12-05', source_ref: OTHER_PHOTO })
    const writes = writesOf(db)
    expect(writes).toHaveLength(2)
    expect(writes.every((w) => w.op === 'upsert' && w.options.onConflict === 'tv_display_id,show_on')).toBe(true)
    expect(writes[1].payload.source_ref).toBe(OTHER_PHOTO)
  })

  it('for today, clears an earlier override and rings the screens', async () => {
    const res = await put({ show_on: TODAY, source_ref: PHOTO })
    expect(res.status).toBe(200)
    expect(writesOf(db)[0].payload.overridden_at).toBeNull()
    expect(ringScreensForDisplay).toHaveBeenCalledWith(db, TV_ID)
  })

  it('a ring that throws never changes the answer', async () => {
    ringScreensForDisplay.mockRejectedValue(new Error('boom'))
    expect((await put({ show_on: TODAY, source_ref: PHOTO })).status).toBe(200)
  })

  it.each([
    ['not a date', 'tomorrow'],
    ['an impossible date', '2026-02-30'],
    ['a short month', '2026-12-5'],
    ['yesterday in the studio\'s zone', '2026-12-01'],
    ['more than a year ahead', '2028-01-01'],
  ])('400 for %s, stores nothing', async (_n, show_on) => {
    const res = await put({ show_on, source_ref: PHOTO })
    expect(res.status).toBe(400)
    expect(writesOf(db)).toEqual([])
  })

  it('400 for a photo from another studio\'s folder or a missing body field, stores nothing', async () => {
    expect((await put({ show_on: TODAY, source_ref: `${LOC_B}/1c000000-0000-4000-8000-000000000001.png` })).status).toBe(400)
    expect((await put({ show_on: TODAY })).status).toBe(400)
    expect((await put({ source_ref: PHOTO })).status).toBe(400)
    expect(writesOf(db)).toEqual([])
  })

  it('a failed write is a fixed 500 and rings nothing', async () => {
    db = scheduleDb({ write: () => ({ data: null, error: { message: 'permission denied for table' } }) })
    const res = await put({ show_on: TODAY, source_ref: PHOTO })
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ success: false, error: 'Could not save the schedule.' })
    expect(ringScreensForDisplay).not.toHaveBeenCalled()
  })
})
