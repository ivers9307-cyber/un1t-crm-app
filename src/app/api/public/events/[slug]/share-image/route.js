// GET /api/public/events/[slug]/share-image
//
// EVENTSHARE.1 — the picture a shared event link shows when the event has no
// hero image of its own: a 1200 × 630 PNG with the event's name, day, time
// and venue and the studio's or host's name, logo and accent colour. The
// page's og:image points here only for such an event (eventShareImage); an
// event with a hero uses the hero's own address and never reaches this route.
//
// Public, no auth: WhatsApp, Instagram and every other link preview fetch it
// with no session. Under /api/public/, so it is already open on the CRM host
// and on every brand and tenant host. It answers only for a published, active
// event, with the same 404 as the event payload for anything else, and draws
// nothing GET /api/public/events/[slug] does not already give.
//
// Drawn by next/og on the Node runtime with its bundled font: no font, emoji
// or image is fetched from another service while it draws (the rules are in
// src/lib/event-share-image.js).

import { ImageResponse } from 'next/og'
import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { getLocationBranding } from '@/lib/location-branding'
import { loadSharedEvent, SHARE_CARD_COLS, SHARE_IMAGE_SIZE } from '@/lib/event-share'
import { shareCardElement, loadOwnLogoDataUri } from '@/lib/event-share-image'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A preview service keeps its own copy for days, which nothing here can
// shorten. What a CDN in front of this route holds is kept short instead (ten
// minutes, then at most an hour stale while it redraws), so an event taken
// off sale stops being served its card soon after. The page's og:image
// address carries the event's last edit (?v=), so an edited event is a new
// address and is drawn again. A refusal is never cached: a 404 held by a CDN
// would outlive the event being published.
const CACHE_CONTROL = 'public, max-age=600, s-maxage=600, stale-while-revalidate=3600'
const NO_STORE = { 'Cache-Control': 'no-store' }

const notFound = () => NextResponse.json({ success: false, error: 'Event not found' }, { status: 404, headers: NO_STORE })

export async function GET(request, props) {
  const params = await props.params
  const db = createServerClient()

  // Same public budget as the event payload: per slug and address, fails open.
  const ip = getClientIp(request)
  const limit = await checkRateLimit(db, `pubeventimg:${params.slug}:${ip}`, { max: 60, windowMs: 5 * 60_000 })
  if (!limit.allowed) return rateLimitResponse(limit)

  // The card's own columns: the page's read embeds every registration, which
  // the card never uses.
  const found = await loadSharedEvent(db, params.slug, { cols: SHARE_CARD_COLS })
  if (found.state === 'error') {
    return NextResponse.json({ success: false, error: 'Could not draw the image' }, { status: 503, headers: NO_STORE })
  }
  if (found.state !== 'public') return notFound()

  const branding = await getLocationBranding(db, found.event.location_id)
  const logoDataUri = await loadOwnLogoDataUri(branding.logoUrl)
  return new ImageResponse(
    shareCardElement({ event: found.event, brand: branding.companyName, logoDataUri }),
    { ...SHARE_IMAGE_SIZE, headers: { 'Cache-Control': CACHE_CONTROL } },
  )
}
