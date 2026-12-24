// /dashboard/engagement — P2-7 (Part B). Engagement → churn analytics:
// does community keep members? Cross-tabs the live member base by friend-count
// tier against the churn radar's at-risk signal + attendance, and tracks app /
// social adoption. Server-rendered (analytics, not live-polling). Gated on the
// engagement_analytics permission (owner + manager + head_coach by default).

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { loadEngagementChurn } from '@/lib/engagement-analytics-data'
import { EmptyState } from '@/components/ui'
import { BlockError } from '@/components/dashboard/BusinessBlocks'
import EngagementReport from '@/components/dashboard/EngagementReport'
import { membershipStateForPage, membershipSettingsHref, canManageMembershipSource, providesCapability } from '@/lib/membership/state-for-page'
import MembershipSourceGate from '@/components/MembershipSourceGate'

export const dynamic = 'force-dynamic'

export default async function DashboardEngagementPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login?redirect=/dashboard/engagement')
  if (!hasPermission(user, 'engagement_analytics')) redirect('/dashboard')

  const locId = user.activeLocation?.id
  const db = createServerClient()
  // W1.M3a — the cross-tab is the churn radar's member base against its
  // at-risk verdict, so without a membership source there are no members
  // to tab. Gate it (the report query does not run) instead of "No
  // engagement data yet".
  const membership = await membershipStateForPage(db, locId)
  let report = null
  let failed = false
  if (providesCapability(membership, 'memberships')) { // UN1TCAP.1: configured is not enough
    // Best-effort — a query failure must not blank the dashboard chrome.
    try {
      report = await loadEngagementChurn(db, locId)
    } catch {
      failed = true
    }
  }

  return (
    <>
      <p className="mb-7 max-w-3xl text-sm text-un1t-subtle">
        Does community keep members? This compares members by how many friends they have in the app
        with their churn risk and attendance, and shows how many use it.
      </p>
      <MembershipSourceGate
        state={membership}
        capability="memberships"
        settingsHref={membershipSettingsHref(locId)}
        canManage={canManageMembershipSource(user, locId)}
      >
        {report ? <EngagementReport report={report} /> : null}
        {failed ? <BlockError label="Engagement figures" /> : null}
        {!report && !failed ? <EmptyState padding="md" title="No engagement data yet for this location." /> : null}
      </MembershipSourceGate>
    </>
  )
}
