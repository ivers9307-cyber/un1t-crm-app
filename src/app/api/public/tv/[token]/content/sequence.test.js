// TVDATE.1 — one TV, one store, the real handlers end to end: what the public
// feed answers after each push, dated image, clear and removal. Nothing in
// tv-schedule or tv-override is mocked, so the precedence rule ("today's
// un-overridden dated row beats the pushed content; the last thing a person did
// wins; the automatic HYROX runner never overrides") is proved across routes.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDb } from '../../../../../../../tests/helpers/fake-db.js'

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {} }),
  headers: async () => ({ get: () => null }),
}))
let db
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/screen-doorbell', () => ({ ringScreensForDisplay: vi.fn(async () => 1) }))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true })),
  peekRateLimit: vi.fn(async () => ({ allowed: true })),
  getClientIp: vi.fn(() => '1.2.3.4'),
  rateLimitResponse: vi.fn(),
}))
vi.mock('@/lib/location-branding', () => ({
  getLocationBranding: vi.fn(async () => ({ logoUrl: null, companyName: 'Gym' })),
}))

import { GET as feedGet } from './route.js'
import { PUT as pushPut, DELETE as clearDelete } from '../../../../admin/tv-displays/[id]/content/route.js'
import { PUT as schedulePut } from '../../../../admin/tv-displays/[id]/schedule/route.js'
import { DELETE as entryDelete } from '../../../../admin/tv-displays/[id]/schedule/[entryId]/route.js'
import { getCurrentUser } from '@/lib/auth'
import { OWNER_A, LOC_A, TV_ID, jsonRequest, paramsOf } from '@/lib/tv-admin.test-helpers.js'

const TOKEN = 'tok-sequence'
const PUSHED = `${LOC_A}/1c000000-0000-4000-8000-000000000001.png`
const DATED = `${LOC_A}/1c000000-0000-4000-8000-000000000002.png`
const DATED_2 = `${LOC_A}/1c000000-0000-4000-8000-000000000003.png`
// 2026-12-01 23:30 UTC is already 2 Dec in Asia/Dubai: the studio's date, not the server's.
const TODAY = '2026-12-02'
const url = (path) => `https://sb.test/storage/v1/object/public/tv-content/${path}`

const feed = async () => {
  const res = await feedGet({ headers: { get: () => null } }, { params: Promise.resolve({ token: TOKEN }) })
  expect(res.status).toBe(200)
  return (await res.json()).content
}
const push = (source_ref, label = null) =>
  pushPut(jsonRequest(`/api/admin/tv-displays/${TV_ID}/content`, 'PUT', { source_type: 'storage', source_ref, label }), paramsOf(TV_ID))
const clear = () => clearDelete(jsonRequest(`/api/admin/tv-displays/${TV_ID}/content`, 'DELETE'), paramsOf(TV_ID))
const schedule = (source_ref, show_on = TODAY) =>
  schedulePut(jsonRequest(`/api/admin/tv-displays/${TV_ID}/schedule`, 'PUT', { show_on, source_ref }), paramsOf(TV_ID))
const removeEntry = (entryId) =>
  entryDelete(new Request('http://test.local/x', { method: 'DELETE' }), { params: Promise.resolve({ id: TV_ID, entryId }) })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-01T23:30:00Z'))
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://sb.test')
  getCurrentUser.mockResolvedValue(OWNER_A)
  db = createFakeDb({
    tables: {
      locations: [{ id: LOC_A, timezone: 'Asia/Dubai' }],
      tv_displays: [{ id: TV_ID, location_id: LOC_A, label: 'Lobby', token: TOKEN, short_code: 'ABCDE2', active: true, rotation: 0 }],
    },
  })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

describe('what the public feed answers across the admin routes (one TV, one store)', () => {
  it('follows the last thing a person did, and a HYROX publish never overrides a dated image', async () => {
    // 1. A pushed image, no dated row.
    expect((await push(PUSHED)).status).toBe(200)
    expect(await feed()).toMatchObject({ source_type: 'storage', resolved_url: url(PUSHED) })
    expect((await feed()).scheduled).toBeUndefined()

    // 2. A dated image for today beats it.
    const scheduled = await (await schedule(DATED)).json()
    expect(scheduled.success).toBe(true)
    expect(await feed()).toMatchObject({ scheduled: true, show_on: TODAY, resolved_url: url(DATED) })

    // 3. Pushing again: the person's push wins, today's row is overridden.
    expect((await push(PUSHED)).status).toBe(200)
    expect(await feed()).toMatchObject({ source_type: 'storage', resolved_url: url(PUSHED) })
    expect((await feed()).scheduled).toBeUndefined()
    expect(db.tables.tv_scheduled_content[0].overridden_at).not.toBeNull()

    // 4. Replacing today's dated image brings the dated image back.
    expect((await schedule(DATED_2)).status).toBe(200)
    expect(db.tables.tv_scheduled_content).toHaveLength(1)
    expect(await feed()).toMatchObject({ scheduled: true, resolved_url: url(DATED_2) })

    // 5. Clear: the person's clear ends today's image too, so the TV is idle.
    expect((await clear()).status).toBe(200)
    expect(await feed()).toBeNull()

    // 6. Schedule today again, then remove that entry: idle.
    const again = (await (await schedule(DATED)).json()).data
    expect(await feed()).toMatchObject({ scheduled: true, resolved_url: url(DATED) })
    expect((await removeEntry(again.id)).status).toBe(200)
    expect(db.tables.tv_scheduled_content).toEqual([])
    expect(await feed()).toBeNull()

    // 7. With a dated image in force, the automatic HYROX runner's write
    //    (straight to tv_content, no route, no override) leaves it showing.
    expect((await schedule(DATED_2)).status).toBe(200)
    const { error } = await db.from('tv_content').upsert({
      tv_display_id: TV_ID, source_type: 'generated', source_ref: 'a1000000-0000-4000-8000-0000000000a1',
      label: 'HYROX', pushed_at: new Date().toISOString(), pushed_by: null, triggered_by: 'cron:hyrox-publish',
    }, { onConflict: 'tv_display_id' })
    expect(error).toBeNull()
    expect(db.tables.tv_content[0].source_type).toBe('generated')
    expect(await feed()).toMatchObject({ scheduled: true, resolved_url: url(DATED_2) })
    expect(db.tables.tv_scheduled_content[0].overridden_at).toBeNull()
  })
})
