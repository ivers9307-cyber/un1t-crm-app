// GET /api/communications/campaigns/results?location_id=…&limit=… — PHONEMKT.1
//
// The studio's sent emails with each one's results, newest first: what the
// phone's Email results screen lists. Totals only, never a recipient.
//
// Service role, so the gate is here: the studio in the query must be one of the
// caller's (404 otherwise) and they must hold Email Marketing THERE (403).
import { NextResponse } from 'next/server'
import { assertLocationAccessOr404 } from '@/lib/auth'
import { withAuth } from '@/lib/with-auth'
import { hasPermissionForLocation } from '@/lib/permissions'
import { UUID_SHAPE } from '@/lib/uuid-shape'
import { NO_EMAIL, serverError } from '@/lib/campaign-session-access'
import { loadCampaignRecipientStats } from '@/lib/campaign-display-stats'
import { SENT_STATUSES, RESULT_COLUMNS, campaignResultRow } from '@/lib/campaign-results'
import { logError } from '@/lib/log'

export const dynamic = 'force-dynamic'

const PAGE = 25
const MAX_LIMIT = 200

function readLimit(raw) {
  const n = Number.parseInt(raw, 10)
  return Number.isFinite(n) ? Math.min(MAX_LIMIT, Math.max(1, n)) : PAGE
}

// withAuth only signs the caller in; the query's studio and email there are judged below.
export const GET = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  const params = new URL(request.url).searchParams
  const locationId = params.get('location_id') || ''
  if (!UUID_SHAPE.test(locationId)) return NextResponse.json({ success: false, error: 'location_id required' }, { status: 400 })
  const guard = assertLocationAccessOr404(user, locationId)
  if (guard) return guard
  if (!hasPermissionForLocation(user, locationId, 'email')) return NO_EMAIL()

  const limit = readLimit(params.get('limit'))
  const { data, error } = await db.from('campaigns')
    .select(RESULT_COLUMNS)
    .eq('location_id', locationId)
    .in('status', [...SENT_STATUSES])
    .order('created_at', { ascending: false })
    .order('id')
    .limit(limit + 1)
  if (error) {
    logError('campaign-results', 'campaigns read failed', { locationId, err: error })
    return serverError('Could not load the emails')
  }

  const page = (data || []).slice(0, limit)
  // One count for the whole page, only for ids the studio's own query returned.
  const stats = await loadCampaignRecipientStats(db, page.map((c) => c.id))
  return NextResponse.json({
    success: true,
    data: {
      emails: page.map((c) => campaignResultRow(c, stats)),
      more: (data || []).length > limit && limit < MAX_LIMIT,
    },
  })
})
