// src/app/api/dashboard/ads/trial-steps/route.js
// GET ?location_id=…&range=… → TRIALPANEL.1. The €39 trial page's steps for
// one studio over a period: what the Ads page's "Trial page steps" panel
// fetches when the period is changed. Counts only (src/lib/ads/trial-steps.js).
//
// This runs on the service role, so the studio is judged here, exactly as the
// Ads page's refresh route judges it: the caller must belong to the studio in
// the query (403) and hold `dashboard_ads` THERE (403), whatever their active
// studio allows. Nothing is counted before both pass.
import { NextResponse } from 'next/server'
import { assertLocationAccess } from '@/lib/auth'
import { withAuth } from '@/lib/with-auth'
import { hasPermissionForLocation } from '@/lib/permissions'
import { UUID_SHAPE } from '@/lib/uuid-shape'
import { loadTrialSteps } from '@/lib/ads/trial-steps'
import { isTrialStepRange } from '@/lib/ads/trial-step-ranges'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// withAuth only signs the caller in; dashboard_ads is judged at the query's studio.
export const GET = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  const params = new URL(request.url).searchParams
  const locationId = params.get('location_id') || ''
  if (!UUID_SHAPE.test(locationId)) return NextResponse.json({ success: false, error: 'location_id required' }, { status: 400 })
  const range = params.get('range')
  if (range != null && !isTrialStepRange(range)) return NextResponse.json({ success: false, error: 'Unknown range' }, { status: 400 })

  const guard = assertLocationAccess(user, locationId)
  if (guard) return guard
  if (!hasPermissionForLocation(user, locationId, 'dashboard_ads')) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })

  const data = await loadTrialSteps(db, locationId, { range })
  // A count that could not be read is never answered as zeros (the read has logged why).
  if (data.failed) return NextResponse.json({ success: false, error: 'The trial page steps could not be read. Try again.' }, { status: 500 })
  return NextResponse.json({ success: true, data })
})
