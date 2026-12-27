// POST /api/public/funnel-event — capture one /start booking-funnel step event
// into funnel_events, so the Ads dashboard can show the drop-off point (overall
// and per-ad) from the CRM's own data. Public (no auth) + rate-limited; a
// best-effort insert that never errors the client — telemetry must never break
// the funnel. Location is resolved from the landing public_path so every row is
// segmented per studio.
//
// PAGES.1 — `page` + `studio` (studio optional on a one-studio page): the
// location is the live page's resolved studio and the row records `page_id`;
// `location_path` is ignored. A page that does not resolve is ignored (200),
// as an unknown path always was. Without `page`, `location_path` names a STUDIO
// PAGE by its slug (the /start funnel's own events): its primary studio and
// page id are the row's.
//
// STEPPEOPLE.1 — a step posted from a server network (Meta's own, or Amazon's
// servers in Oregon: an ad's page being checked in a real browser) is not a
// person's, so it is not stored. See fromServerNetwork below.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { parseFunnelEvent } from '@/lib/funnel-events'
import { resolvePublicPageRequest } from '@/lib/landing-pages'
import { resolveLandingPath } from '@/lib/public-landing'
import { serverNetworkOf } from '@/lib/server-networks'
import { logInfo, logWarn } from '@/lib/log'

export const runtime = 'nodejs'

const PageFields = z.object({
  page: z.string().trim().max(40).optional(),
  studio: z.string().trim().max(40).optional(),
})
const ignored = () => NextResponse.json({ success: true, data: { ignored: true } })

export async function POST(request) {
  const db = createServerClient()
  const ip = getClientIp(request)
  const body = await request.json().catch(() => ({}))

  if (typeof body?.page === 'string' && body.page.trim()) {
    const fields = PageFields.safeParse({ page: body.page, studio: typeof body.studio === 'string' ? body.studio : undefined })
    if (!fields.success) return ignored()
    // Resolved first, then limited on the RESOLVED studio path (the legacy
    // key for that studio); nothing resolved shares an 'unresolved' bucket.
    const r = await resolvePublicPageRequest(db, { hostname: request.headers.get('host'), page: fields.data.page, studio: fields.data.studio, requireEnabled: false })
    const limit = await checkRateLimit(db, `funnelevt:${r.ok ? r.publicPath : 'unresolved'}:${ip}`, { max: 60, windowMs: 10 * 60_000 })
    if (!limit.allowed) return rateLimitResponse(limit, 'Too many events.')
    const event = parseFunnelEvent(body)
    if (!event || !r.ok) return ignored()
    if (fromServerNetwork(request, ip, event)) return ignored()
    return insertEvent(db, { locationId: r.locationId, pageId: r.pageId }, event)
  }

  const publicPath = typeof body.location_path === 'string' ? body.location_path.slice(0, 64) : 'stillorgan'

  // A full funnel is ~6 events; allow bursts + refreshes without abuse.
  // SAAS-6: tenant-keyed (the landing public_path, resolved to a studio
  // below) — one tenant's funnel telemetry can never consume another
  // tenant's window for the same IP. Body parse is pure so it can run
  // first to expose the path. Keyed on the path as the resolver below reads
  // it (resolveLandingPath), so every spelling of one studio's path shares
  // one window.
  const limit = await checkRateLimit(db, `funnelevt:${resolveLandingPath(publicPath)}:${ip}`, { max: 60, windowMs: 10 * 60_000 })
  if (!limit.allowed) return rateLimitResponse(limit, 'Too many events.')

  const event = parseFunnelEvent(body)
  // Unknown/invalid step → silently ignore (200) rather than error the client.
  if (!event) return ignored()
  // The studio page the path names. Telemetry never errors the client: a
  // miss or a failed read is ignored (the resolver logs the failure).
  const r = await resolvePublicPageRequest(db, { hostname: request.headers.get('host'), legacyPath: publicPath, requireEnabled: false })
  if (!r.ok) return ignored()
  if (fromServerNetwork(request, ip, event)) return ignored()
  return insertEvent(db, { locationId: r.locationId, pageId: r.pageId }, event)
}

// STEPPEOPLE.1: did this step come from a server network, not from a person?
// Asked last, of a step that is about to be stored, so the caller has spent
// its budget like anyone and each line below is exactly one row left out. The
// line copies the network, the funnel and step as posted and what the browser
// called itself (the one thing the 27 Dec 2026 loads could not be asked): never
// the address, the tab's id or an ad field. Every funnel that posts here is
// screened, not only the trial card's.
function fromServerNetwork(request, ip, event) {
  const network = serverNetworkOf(ip)
  if (!network) return false
  logInfo('funnel-event', 'step from a server network not stored', {
    network,
    funnel: event.funnel,
    step: event.step,
    browser: request.headers.get('user-agent')?.slice(0, 200) || null,
  })
  return true
}

// Best-effort: a failed insert is logged (the code only) and still answers success.
async function insertEvent(db, { locationId, pageId }, event) {
  try {
    const { error } = await db.from('funnel_events').insert({
      location_id: locationId,
      ...(pageId ? { page_id: pageId } : {}),
      session_id: event.session_id,
      funnel: event.funnel,
      step: event.step,
      ad_provider: event.ad_provider,
      ad_external_id: event.ad_external_id,
      utm_campaign: event.utm_campaign,
      utm_content: event.utm_content,
      utm_term: event.utm_term,
      meta: event.meta,
    })
    if (error) logWarn('funnel-event', 'insert failed', { code: error.code ?? null })
  } catch (e) {
    logWarn('funnel-event', 'insert failed', { err: e })
  }
  return NextResponse.json({ success: true })
}
