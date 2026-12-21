// GET /sitemap.xml — EVENTSHARE.2: a route handler, so the answer can carry a
// public budget and a shared cache (a metadata sitemap.js can do neither).
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({ db: { marker: 'db' }, limit: { allowed: true }, entries: [] }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => mocks.db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn(async () => mocks.limit),
  getClientIp: () => '203.0.113.9',
  rateLimitResponse: () => new Response('slow down', { status: 429 }),
}))
vi.mock('@/lib/public-sitemap', async (original) => ({
  ...(await original()),
  sitemapEntriesForHost: vi.fn(async () => { if (mocks.entries instanceof Error) throw mocks.entries; return mocks.entries }),
}))

const { GET } = await import('./route.js')
const { checkRateLimit } = await import('@/lib/rate-limit')
const { sitemapEntriesForHost } = await import('@/lib/public-sitemap')

const get = (host = 'Gym-A.repset.ie:443') => GET(new Request('https://gym-a.repset.ie/sitemap.xml', { headers: { host } }))

beforeEach(() => { mocks.limit = { allowed: true }; mocks.entries = []; vi.clearAllMocks() })

describe('GET /sitemap.xml', () => {
  it('answers the host\'s entries as sitemap XML, with a short shared cache', async () => {
    mocks.entries = [
      { url: 'https://gym-a.repset.ie/event/a&b', lastModified: '2026-05-01T09:00:00+00:00' },
      { url: 'https://gym-a.repset.ie/h/some-host' },
    ]
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/xml; charset=utf-8')
    expect(res.headers.get('cache-control')).toBe('private, max-age=900')
    expect(await res.text()).toBe([
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      '<url><loc>https://gym-a.repset.ie/event/a&amp;b</loc><lastmod>2026-05-01T09:00:00.000Z</lastmod></url>',
      '<url><loc>https://gym-a.repset.ie/h/some-host</loc></url>',
      '</urlset>',
      '',
    ].join('\n'))
    expect(sitemapEntriesForHost).toHaveBeenCalledWith(mocks.db, 'Gym-A.repset.ie:443')
  })
  it('is budgeted per host and address, the host as the proxy reads it', async () => {
    mocks.limit = { allowed: false }
    const res = await get()
    expect(res.status).toBe(429)
    expect(checkRateLimit).toHaveBeenCalledWith(mocks.db, 'pubsitemap:gym-a.repset.ie:203.0.113.9', { max: 30, windowMs: 300000 })
    expect(sitemapEntriesForHost).not.toHaveBeenCalled()
  })
  it('a failed read is a 503 nobody caches, never an empty sitemap', async () => {
    mocks.entries = new Error('sitemap: events read failed')
    const res = await get()
    expect(res.status).toBe(503)
    expect(res.headers.get('cache-control')).toBe('no-store')
  })
})
