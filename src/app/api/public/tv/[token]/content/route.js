// TV.1 — public read endpoint for the /tv page.
//
// GET /api/public/tv/[token]/content   ([token] is the token, or the TV's short code)
//
// No auth header — the token IS the auth. The response never carries the
// token. The page polls this every 6s (60s in kiosk mode) and reloads when
// the content key changes. Service-role supabase client bypasses RLS (the
// table's RLS is for the authenticated admin path; the TV itself has no
// session).
//
// The work, the rate limiting and the response shape live in
// src/lib/tv-feed.js (resolveTvFeed), shared with the cast pages' first render:
//   200 { timezone, display: { id, label, location_id, rotation, logo_url, company_name }, content: { ... } | null }
//   404 { error: 'invalid_token' }  no such TV, or an inactive one
//   500 { error: 'lookup_failed' }  the display read failed: the TV stays idle and keeps polling
//   429 the standard rateLimitResponse

import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase'
import { getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { resolveTvFeed } from '@/lib/tv-feed'

export const dynamic = 'force-dynamic'

export async function GET(request, props) {
  const { token } = await props.params
  const db = createServerClient()
  const r = await resolveTvFeed(db, token, { ip: getClientIp(request), nowMs: Date.now() })
  if (r.rateLimit) return rateLimitResponse(r.rateLimit)
  return NextResponse.json(r.body, { status: r.status })
}
