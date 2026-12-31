// GET /api/communications/campaigns/[id]/results — PHONEMKT.1
//
// One sent email's results, for the phone. Totals only, never a recipient. The
// links and what people did next are their own requests, as on the web
// (/api/campaigns/[id]/links and /outcomes), so one failing hides only itself.
//
// Gate: loadCampaignForUser — another studio's campaign is 404, and Email
// Marketing is judged at the campaign's own studio (403).
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { loadCampaignForUser } from '@/lib/campaign-session-access'
import { loadCampaignRecipientStats } from '@/lib/campaign-display-stats'
import { RESULT_COLUMNS, campaignResultRow } from '@/lib/campaign-results'

export const dynamic = 'force-dynamic'

export const GET = withAuth({ permission: null, location: false }, async ({ user, db, params }) => {
  const { campaign, response } = await loadCampaignForUser(db, user, params?.id, RESULT_COLUMNS)
  if (response) return response
  const stats = await loadCampaignRecipientStats(db, [campaign.id])
  return NextResponse.json({ success: true, data: campaignResultRow(campaign, stats) })
})
