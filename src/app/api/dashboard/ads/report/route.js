// src/app/api/dashboard/ads/report/route.js
// GET ?location_id=… → PHONEMKT.1. The Ads page's last 30 days for one studio,
// as the phone's Ads report draws it: the key figures, spend and bookings by
// day, and every ad. The numbers are loadAdsDashboard's, the read behind
// /dashboard/ads, so the phone and the web page cannot disagree. The trial page
// steps are their own request (/api/dashboard/ads/trial-steps), as on the web.
//
// This runs on the service role, so the studio is judged here, exactly as the
// trial-steps route judges it: the caller must belong to the studio in the
// query (403) and hold `dashboard_ads` THERE (403), whatever their active
// studio allows. Nothing is read before both pass.
import { NextResponse } from 'next/server'
import { assertLocationAccess } from '@/lib/auth'
import { withAuth } from '@/lib/with-auth'
import { hasPermissionForLocation } from '@/lib/permissions'
import { UUID_SHAPE } from '@/lib/uuid-shape'
import { loadAdsDashboard } from '@/lib/ads/read'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const REPORT_DAYS = 30
const UNREADABLE = 'The ads report could not be read. Try again.'

// withAuth only signs the caller in; dashboard_ads is judged at the query's studio.
export const GET = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  const locationId = new URL(request.url).searchParams.get('location_id') || ''
  if (!UUID_SHAPE.test(locationId)) return NextResponse.json({ success: false, error: 'location_id required' }, { status: 400 })

  const guard = assertLocationAccess(user, locationId)
  if (guard) return guard
  if (!hasPermissionForLocation(user, locationId, 'dashboard_ads')) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })

  // Whether the figures are fresh. An unreadable account list is a failure, not
  // "no account connected".
  const { data: accounts, error } = await db
    .from('ad_accounts')
    .select('last_sync_error, last_synced_at')
    .eq('location_id', locationId)
    .eq('is_active', true)
  if (error) {
    logError('ads-report', 'ad_accounts read failed', { locationId, err: error })
    return NextResponse.json({ success: false, error: UNREADABLE }, { status: 500 })
  }

  let dash
  try {
    dash = await loadAdsDashboard(db, locationId, REPORT_DAYS, { strict: true })
  } catch (err) {
    logError('ads-report', 'the ads report could not be read', { locationId, err })
    return NextResponse.json({ success: false, error: UNREADABLE }, { status: 500 })
  }

  const active = accounts || []
  return NextResponse.json({
    success: true,
    data: {
      days: REPORT_DAYS,
      kpis: dash.kpis,
      trend: dash.trend,
      perAd: dash.perAd,
      // The provider's own error text stays on the web page and in the log.
      sync: {
        connected: active.length > 0,
        failing: active.some((a) => a.last_sync_error),
        lastSyncedAt: active.map((a) => a.last_synced_at).filter(Boolean).sort().slice(-1)[0] || null,
      },
    },
  })
})
