// GET /api/mobile/radar
//
// MOBILE-RADAR — the radar glance for the phone app. Returns the
// churn radar SUMMARY only (headline counts + weekly trend +
// outreach effectiveness) — never the scored member/contact lists, and it
// writes nothing.
//
// Gated on the caller's MOBILE permission (permissions.mobile.churn_radar)
// — separate from the web sidebar permission so an operator can grant the
// phone glance without the desktop dashboard.
//
// MOBILE-RADAR.2 — the answer also says whether this person may act on the
// radar from the phone: `data.canAct`, the WEB churn_radar permission at the
// active studio, the same hasPermission() the web radar routes judge. It is a
// hint for the screen and nothing else: when true the phone reads the member
// list from GET /api/churn-radar and posts to /api/churn-radar/action, and
// those routes judge every call themselves. A person with only the mobile key
// gets canAct false and keeps the glance: no names, no actions. Win-back,
// quarantine, the overdue tabs and the settings stay on web.
//
// CONTACTLOG.2 — the Lead Radar is retired (the board's "Not contacted"
// filter replaces it). `lead` stays in the answer, always null, so a phone
// on an older bundle hides the section instead of breaking.
//
// Auth: Supabase JWT in the Authorization header (getCurrentUser's
// Bearer fallback) + the x-active-location header from the mobile
// location switcher — same contract as /api/mobile/me. withAuth signs the
// caller in (401); the studio (400) and the permission (403) keep their order
// and texts here. A failed section says 'fetch_failed' (the phone shows its
// own copy); the cause goes to the log, never to the phone.

import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { hasMobilePermission, hasPermission } from '@/lib/permissions'
import { logError } from '@/lib/log'
import { loadRadar } from '@/lib/churn-radar-data'
import { radarAvailability } from '@/lib/radar-availability'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// loadRadar pages a few thousand rows and run the
// scoring. Single-tenant in practice; 60s leaves ample headroom.
export const maxDuration = 60

export const GET = withAuth({ permission: null, location: false }, async ({ user, db }) => {
  const locationId = user.activeLocation?.id
  if (!locationId) {
    return NextResponse.json({ success: false, error: 'No active location' }, { status: 400 })
  }

  const canChurn = hasMobilePermission(user, 'churn_radar')
  if (!canChurn) {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })
  }

  // MOBILE-RADAR.2 — the web permission, at the active studio, exactly as
  // GET /api/churn-radar and POST /api/churn-radar/action ask it. Never the
  // mobile key: that one grants the glance only.
  const data = { churn: null, lead: null, canAct: hasPermission(user, 'churn_radar') }

  // UN1TRADAR.1 — a source without membership data: both sections stay null
  // (the screen already hides a null section). Asked once; an unreadable
  // source is a per-section error, as a failed load is.
  let avail
  try {
    avail = await radarAvailability(db, locationId, { module: 'mobile-radar' })
  } catch (e) {
    logError('mobile-radar', 'radar availability unreadable', { locationId, err: e })
    data.churnError = 'fetch_failed'
    return NextResponse.json({ success: true, data })
  }
  if (!avail.available) return NextResponse.json({ success: true, data })

  // A failed load surfaces as a per-section flag, as before.
  {
    try {
      const { summary } = await loadRadar(db, locationId)
      data.churn = {
        activeBase: summary.activeBase || 0,
        atRisk: summary.atRisk || 0,
        highRisk: summary.highRisk || 0,
        overdue: summary.overdue || 0,
        paused: summary.paused || 0,
        quarantine: summary.quarantine || 0,
        revenueAtRiskCents: summary.revenueAtRiskCents || 0,
        overdueValueCents: summary.overdueValueCents || 0,
        // UN1TRADAR.2 — only when the total includes an estimate
        ...(summary.overdueValueEstimated === true ? { overdueValueEstimated: true } : {}),
        recovery: summary.recovery || null,
        trend: summary.trend || null,
      }
    } catch (e) {
      logError('mobile-radar', 'radar load failed', { locationId, err: e })
      data.churnError = 'fetch_failed'
    }
  }

  return NextResponse.json({ success: true, data })
})
