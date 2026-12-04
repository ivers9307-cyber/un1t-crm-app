// The legacy funnel event (no `page`) names a studio page by `location_path`,
// which the resolver reads leniently (resolveLandingPath). The limiter counts
// on the same reading, so one visitor has one budget per studio.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../tests/helpers/fake-db.js'

let db
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/landing-pages', async (orig) => {
  const { resolveLandingPath } = await import('@/lib/public-landing')
  return {
    ...(await orig()),
    resolvePublicPageRequest: vi.fn(async (_db, { legacyPath }) => {
      const slug = resolveLandingPath(legacyPath)
      if (slug !== 'teststudio') return { ok: false, reason: 'not_found' }
      return { ok: true, pageId: null, page: { slug }, studioRow: {}, locationId: 'a0000000-0000-4000-8000-000000000001', publicPath: slug, blocks: [], attribution: {} }
    }),
  }
})

import { POST } from './route'

const post = (location_path) => POST(new Request('http://localhost/api/public/funnel-event', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.7' },
  body: JSON.stringify({ funnel: 'start', step: 'view', session_id: 'sess-12345678', location_path }),
}))

beforeEach(() => {
  const buckets = new Map()
  db = createFakeDb({
    tables: { funnel_events: [] },
    rpc: {
      rate_limit_hit: ({ p_key, p_window_start }) => {
        const k = `${p_key}|${p_window_start}`
        buckets.set(k, (buckets.get(k) || 0) + 1)
        return buckets.get(k)
      },
    },
  })
})

describe('POST /api/public/funnel-event: the legacy event is limited per studio, however its path is spelled', () => {
  it('a visitor over a studio\'s budget is refused under every spelling of its path', async () => {
    for (let i = 0; i < 60; i++) expect((await post('teststudio')).status).toBe(200)
    expect((await post('teststudio')).status).toBe(429)
    for (const spelling of ['TestStudio', 'teststudio.', 'test_studio']) {
      expect((await post(spelling)).status, spelling).toBe(429)
    }
    expect(db.tables.funnel_events).toHaveLength(60)
  })
})
