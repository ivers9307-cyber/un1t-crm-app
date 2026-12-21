// GET /sitemap.xml — EVENTSHARE.1/.2. The public event pages, host pages and
// series pages whose address is on the host being asked
// (src/lib/public-sitemap.js): one deployment serves many tenants' hosts, and
// each host's sitemap lists only its own. The CRM host has none.
//
// A route handler, not the `sitemap.js` metadata file: that convention can
// neither refuse a request nor set a header, and this answer needs both. It
// is a public read that pages through a tenant's events, so it has a public
// budget (per host and address, fails open, as the event payload does) and a
// short shared cache: a CDN holds it fifteen minutes and may serve it an hour
// stale while it is read again, so a crawler's repeat visits cost no read.
// A failed read is a 503 nobody caches, never an empty sitemap.
//
// Reachable with no session on every brand and tenant host: '/sitemap.xml'
// and '/robots.txt' are framework assets there (isFrameworkAsset,
// src/lib/brands.js), which the proxy passes before any allowlist. On the CRM
// host it stays behind the sign-in gate, where it would be empty anyway.
import { createServerClient } from '@/lib/supabase'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { normalizeHost } from '@/lib/brands'
import { sitemapEntriesForHost, sitemapXml } from '@/lib/public-sitemap'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'
// Read per request: the answer depends on the Host header.
export const dynamic = 'force-dynamic'

// Not shared-cached: the answer differs per host, and a shared cache that did
// not key on Host would hand one tenant's sitemap to another. The budget
// above bounds the cost; a crawler may keep its own copy for 15 minutes.
const CACHE_CONTROL = 'private, max-age=900'

export async function GET(request) {
  const db = createServerClient()
  const host = request.headers.get('host')
  const limit = await checkRateLimit(db, `pubsitemap:${normalizeHost(host)}:${getClientIp(request)}`, { max: 30, windowMs: 5 * 60_000 })
  if (!limit.allowed) return rateLimitResponse(limit)
  try {
    const entries = await sitemapEntriesForHost(db, host)
    return new Response(sitemapXml(entries), {
      status: 200,
      headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': CACHE_CONTROL },
    })
  } catch (err) {
    logError('sitemap', 'sitemap read failed', { err, host: normalizeHost(host) })
    return new Response('Sitemap unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
}
