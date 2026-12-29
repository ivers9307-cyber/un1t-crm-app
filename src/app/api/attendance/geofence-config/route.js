// GET /api/attendance/geofence-config
//
// GEO-ATT.3 — the mobile app calls this after auth bootstrap (and on
// foreground) to learn which geofence regions to register and whether
// the background-location permission gate applies to this user.
// Scoped to the caller's own assignments — no params, no IDOR surface.
//
// ONBOARD.7 — who is asked is src/lib/location-rule.js: somebody on a published
// rota at a studio that records arrivals, not excused there and not waiting for
// an answer. `by_hand`: they are on a rota where they clock in by hand instead.

import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { logError } from '@/lib/log'
import { DEFAULT_GATE_COPY } from '@/lib/geofence-attendance'
import { loadLocationRule } from '@/lib/location-rule'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Signed in only: the caller's own assignments, any studio, no active-studio
// rule. A failed read is logged and answered with a fixed 400, and the phone
// changes nothing.
export const GET = withAuth({ permission: null, location: false }, async ({ user, db }) => {
  let studios
  try {
    studios = await loadLocationRule(db, user.id)
  } catch (err) {
    logError('geofence-config', 'the location rule could not be read', { err: err?.message })
    return NextResponse.json({ success: false, error: 'Could not read your studios.' }, { status: 400 })
  }
  const region = ({ id, geo }) => ({ location_id: id, latitude: geo.latitude, longitude: geo.longitude, radius_m: geo.radiusM })
  const asked = studios.filter((s) => s.asked)
  const waiting = studios.some((s) => s.waiting)
  return NextResponse.json({
    success: true,
    data: {
      required: asked.length > 0,
      gate_copy: asked[0]?.geo.gateCopy || DEFAULT_GATE_COPY,
      // iOS caps region monitoring at 20 per app: keep headroom.
      regions: asked.slice(0, 15).map(region),
      // HOME-LOC.1 — every studio of theirs, for the Home/on-site resolver,
      // which only compares distances on the phone itself.
      all_regions: studios.map(region),
      by_hand: studios.some((s) => s.rostered && (s.exempt || s.waiting)),
      excuse: waiting ? 'waiting' : null,
    },
  })
})
