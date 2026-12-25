// GET /api/public/events/[slug]/share-image — EVENTSHARE.1: the generated
// share card, for a public event only.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../../tests/helpers/fake-db.js'

const mocks = vi.hoisted(() => ({ db: null, limit: { allowed: true } }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => mocks.db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn(async () => mocks.limit),
  getClientIp: () => '203.0.113.9',
  rateLimitResponse: () => new Response('slow down', { status: 429 }),
}))

const { GET } = await import('./route.js')
const { checkRateLimit } = await import('@/lib/rate-limit')

const LOC = '00000000-0000-4000-8000-0000000000a1'
function seed(errors = {}) {
  mocks.db = createFakeDb({
    tables: {
      locations: [{ id: LOC, name: 'North Studio', timezone: 'Europe/Dublin' }],
      company_settings: [{ location_id: LOC, company_name: 'Gym A', logo_url: 'https://cdn.example.test/logo.png' }],
      org_settings: [],
      race_events: [
        { id: 'ev-1', slug: 'north-jul18-1000', name: 'Summer Throwdown', location_id: LOC, active: true, status: 'published', race_date: '2026-07-18' },
        { id: 'ev-2', slug: 'a-draft', name: 'Draft', location_id: LOC, active: true, status: 'draft' },
      ],
      race_event_slug_aliases: [], race_waves: [], race_registrations: [], teams: [], event_hosts: [],
    },
    errors,
  })
}
const get = (slug) => GET(new Request(`https://gym-a.example.test/api/public/events/${slug}/share-image`), { params: Promise.resolve({ slug }) })

beforeEach(() => { mocks.limit = { allowed: true }; seed() })

describe('GET /api/public/events/[slug]/share-image', () => {
  it('draws a PNG for a public event, cacheable, without fetching a logo from another host', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const res = await get('north-jul18-1000')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    // Short: an event taken off sale must not keep its card for a day.
    expect(res.headers.get('cache-control')).toBe('public, max-age=600, s-maxage=600, stale-while-revalidate=3600')
    const bytes = Buffer.from(await res.arrayBuffer())
    expect(bytes.subarray(1, 4).toString()).toBe('PNG')
    expect(fetchSpy.mock.calls.map(([u]) => String(u?.url || u)).filter((u) => !u.startsWith('data:'))).toEqual([])
    fetchSpy.mockRestore()
  }, 30_000)
  it('an event that is not public, and an unknown slug, are the same 404', async () => {
    const draft = await get('a-draft')
    const missing = await get('no-such-event')
    expect(draft.status).toBe(404)
    expect(missing.status).toBe(404)
    expect(draft.headers.get('cache-control')).toBe('no-store')
    expect(await draft.json()).toEqual(await missing.json())
  })
  it('a failed read is a 503, never a 404', async () => {
    seed({ race_events: { select: { message: 'boom' } } })
    const res = await get('north-jul18-1000')
    expect(res.status).toBe(503)
    expect(res.headers.get('cache-control')).toBe('no-store')
  })
  it('reads the event without its registrations: the card never uses them', async () => {
    const selects = []
    const from = mocks.db.from.bind(mocks.db)
    mocks.db.from = (table) => {
      const builder = from(table)
      const select = builder.select.bind(builder)
      builder.select = (cols, ...rest) => { if (table === 'race_events') selects.push(String(cols)); return select(cols, ...rest) }
      return builder
    }
    expect((await get('north-jul18-1000')).status).toBe(200)
    expect(selects.length).toBe(1)
    expect(selects[0]).not.toMatch(/race_registrations|teams/)
  }, 30_000)
  it('is budgeted per slug and address', async () => {
    mocks.limit = { allowed: false }
    expect((await get('north-jul18-1000')).status).toBe(429)
    expect(checkRateLimit).toHaveBeenLastCalledWith(mocks.db, 'pubeventimg:north-jul18-1000:203.0.113.9', { max: 60, windowMs: 300000 })
  })
})
