// TVDATE.1 — the TV admin page's server load names its columns: the rows
// reach a client component, so no `*` (CLAUDE.md, data access).

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeFakeDb } from '@/lib/tv-admin.test-helpers'
import { TV_DISPLAY_COLUMNS, TV_CONTENT_COLUMNS, TV_TEMPLATE_COLUMNS } from '@/lib/tv-admin'

let db
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/auth', () => ({ getCurrentUser: vi.fn(async () => ({ id: 'u-1', activeLocation: { id: 'loc-1' } })) }))
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true }))
vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/tv-schedule', () => ({ readScheduledTodayByDisplay: vi.fn(async () => ({ byDisplay: new Map(), error: null })) }))
vi.mock('./TVAdmin', () => ({ default: () => null }))

import TVDisplaysAdmin from './page.js'

beforeEach(() => {
  db = makeFakeDb((c) => (c.table === 'tv_displays'
    ? { data: [{ id: 'tv-1', tv_content: null }], error: null }
    : { data: [], error: null }))
})

describe('/tv-displays page', () => {
  it('selects the named display and content columns, never *', async () => {
    const el = await TVDisplaysAdmin()
    const tvs = db.calls.find((c) => c.table === 'tv_displays')
    expect(tvs.columns).toBe(`${TV_DISPLAY_COLUMNS}, tv_content(${TV_CONTENT_COLUMNS})`)
    expect(el.props.initialDisplays).toEqual([{ id: 'tv-1', tv_content: null, scheduled_today: null }])
  })

  it('selects the named template columns, never *', async () => {
    await TVDisplaysAdmin()
    const tpls = db.calls.find((c) => c.table === 'tv_templates')
    expect(tpls.columns).toBe(TV_TEMPLATE_COLUMNS)
  })
})
