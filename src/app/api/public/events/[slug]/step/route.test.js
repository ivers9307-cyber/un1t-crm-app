// EVENTFUNNEL.1 — POST /api/public/events/[slug]/step: the signup page's
// funnel-step beacon. One row per (event, session, step); a repeat is not
// counted; a draft is 404; a staff member or host is not counted; telemetry
// never 5xxs the visitor.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb } from '@/lib/event-waitlist.test-helpers'

let db
let race
let insertAnswer
let viewer
let limit
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn(async () => limit),
  getClientIp: vi.fn(() => '1.2.3.4'),
  rateLimitResponse: vi.fn(() => new Response(JSON.stringify({ success: false, error: 'rate limited' }), { status: 429 })),
}))
vi.mock('@/lib/event-viewer', () => ({ isStaffOrHostViewer: vi.fn(async () => viewer) }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))

const { POST } = await import('./route.js')
const { logWarn } = await import('@/lib/log')
const { checkRateLimit } = await import('@/lib/rate-limit')

const RACE = { id: 'e1', active: true, status: 'published' }
const post = (body) => POST(
  new Request('https://un1t.example.test/api/public/events/mob/step', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  { params: Promise.resolve({ slug: 'mob' }) },
)
const inserted = () => db.queries.find((q) => q.table === 'event_funnel_steps' && q.action === 'insert')

beforeEach(() => {
  vi.clearAllMocks()
  race = RACE
  viewer = false
  limit = { allowed: true }
  insertAnswer = { data: null, error: null }
  db = fakeDb((q) => {
    if (q.table === 'race_events') return { data: race, error: null }
    if (q.table === 'event_funnel_steps') return insertAnswer
    return { data: null, error: null }
  })
})

describe('POST /api/public/events/[slug]/step', () => {
  it('records each of the two steps against the event the slug names, and nothing else about the visitor', async () => {
    for (const step of ['form_start', 'checkout_opened']) {
      const res = await post({ session_id: 'sess-000001', step, attribution: { utm_source: 'instagram' } })
      expect(res.status).toBe(200)
      expect((await res.json()).data).toEqual({ recorded: true })
    }
    const rows = db.queries.filter((q) => q.table === 'event_funnel_steps').map((q) => q.payload)
    expect(rows).toEqual([
      { race_event_id: 'e1', session_id: 'sess-000001', step: 'form_start' },
      { race_event_id: 'e1', session_id: 'sess-000001', step: 'checkout_opened' },
    ])
    const read = db.queries.find((q) => q.table === 'race_events')
    expect(read.ops).toEqual(expect.arrayContaining([['eq', 'slug', 'mob'], ['eq', 'active', true], ['eq', 'status', 'published']]))
  })
  it('is limited per slug and IP, before anything is read', async () => {
    limit = { allowed: false }
    expect((await post({ session_id: 'sess-000001', step: 'form_start' })).status).toBe(429)
    expect(checkRateLimit).toHaveBeenCalledWith(db, 'event-step:mob:1.2.3.4', { max: 60, windowMs: 300_000 })
    expect(db.queries.length).toBe(0)
  })
  it('the same step by the same session is not counted twice, and still answers 200 without a log line', async () => {
    insertAnswer = { data: null, error: { code: '23505', message: 'duplicate key' } }
    const res = await post({ session_id: 'sess-000001', step: 'form_start' })
    expect(res.status).toBe(200)
    expect((await res.json()).data).toEqual({ recorded: false })
    expect(logWarn).not.toHaveBeenCalled()
  })
  it('another insert error, or a failed event read, is logged and still answers 200 recorded:false', async () => {
    insertAnswer = { data: null, error: { code: '42P01', message: 'boom' } }
    const res = await post({ session_id: 'sess-000001', step: 'form_start' })
    expect(res.status).toBe(200)
    expect((await res.json()).data).toEqual({ recorded: false })
    expect(logWarn).toHaveBeenCalledTimes(1)
    db = fakeDb((q) => (q.table === 'race_events' ? { data: null, error: { message: 'down' } } : { data: null, error: null }))
    const res2 = await post({ session_id: 'sess-000001', step: 'form_start' })
    expect(res2.status).toBe(200)
    expect((await res2.json()).data).toEqual({ recorded: false })
    expect(inserted()).toBeUndefined()
  })
  it('404 for a draft event and for an unknown slug; nothing is inserted', async () => {
    race = { ...RACE, status: 'draft' }
    expect((await post({ session_id: 'sess-000001', step: 'form_start' })).status).toBe(404)
    race = null
    expect((await post({ session_id: 'sess-000001', step: 'form_start' })).status).toBe(404)
    expect(inserted()).toBeUndefined()
  })
  it('a signed-in staff member or host is not counted', async () => {
    viewer = true
    const res = await post({ session_id: 'sess-000001', step: 'checkout_opened' })
    expect(res.status).toBe(200)
    expect((await res.json()).data).toEqual({ recorded: false })
    expect(inserted()).toBeUndefined()
  })
  it('400 for a bad session id or a step that is not beaconed', async () => {
    expect((await post({ session_id: 'short', step: 'form_start' })).status).toBe(400)
    for (const step of ['submitted', 'paid', 'view', '', undefined]) expect((await post({ session_id: 'sess-000001', step })).status).toBe(400)
    expect(inserted()).toBeUndefined()
  })
})
