// ADS-REPORT.3 — /dashboard/ads. Paid-ad performance: spend, cost per
// booked class, blended CTR, and a per-ad breakdown sorted by cost-
// efficiency. Gated on `dashboard_ads` (see shared/permissions.js —
// owner + manager by default; head_coach and staff off).
//
// v1 is provider-agnostic — loadAdsDashboard() doesn't distinguish
// Meta vs any future provider, so this page shows a single "Meta"
// label rather than provider-filter tabs. A TikTok tab is a later
// phase once a second provider actually lands rows in ad_entities.
//
// recharts (~150KB) must not ship in the server-rendered path, and
// Next 16 rejects `dynamic(..., { ssr: false })` inside a Server
// Component — so the lazy import lives in AdsTrendChartLazy.jsx (a
// 'use client' wrapper), same shape as MembershipPanel.jsx wrapping
// MembershipFlowsChart.jsx.

import { redirect, notFound } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { loadAdsDashboard } from '@/lib/ads/read'
import { loadFunnel } from '@/lib/ads/funnel'
import { loadTrialSteps } from '@/lib/ads/trial-steps'
import { EmptyState, Tag } from '@/components/ui'
import { Notice, Section } from '@/components/dashboard/Report'
import AdsKpiStrip from '@/components/dashboard/AdsKpiStrip'
import AdsPerAdTable from '@/components/dashboard/AdsPerAdTable'
import AdsTrendChart from '@/components/dashboard/AdsTrendChartLazy'
import AdsRefreshButton from '@/components/dashboard/AdsRefreshButton'
import AdsFunnelPanel from '@/components/dashboard/AdsFunnelPanel'
import AdsTrialStepsPanel from '@/components/dashboard/AdsTrialStepsPanel'
import { zoneOfLocation } from '@/lib/location-time'

export const dynamic = 'force-dynamic'

export default async function AdsDashboardPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  // 404, not 403 — repo's IDOR convention (detail/gated routes don't
  // reveal their own existence to a user who lacks the permission).
  if (!hasPermission(user, 'dashboard_ads')) notFound()

  if (!user.activeLocation?.id) {
    return (
      <EmptyState
        title="Select a studio to view ads"
        description="Ad performance is shown one studio at a time. Choose a studio to see its spend and bookings."
      />
    )
  }

  const db = createServerClient()
  const locationId = user.activeLocation.id
  const dash = await loadAdsDashboard(db, locationId, 30)
  const funnel = await loadFunnel(db, locationId, 30)
  // TRIALPANEL.1: the €39 trial page's steps, for this studio only (the same
  // scoping as everything above: the active studio, behind dashboard_ads).
  const trialSteps = await loadTrialSteps(db, locationId)

  const { data: accounts } = await db
    .from('ad_accounts')
    .select('provider, last_sync_error, last_synced_at, is_active')
    .eq('location_id', locationId)

  const activeAccounts = (accounts || []).filter((a) => a.is_active)
  const providers = [...new Set(activeAccounts.map((a) => a.provider).filter(Boolean))]
  const erroringAccount = activeAccounts.find((a) => a.last_sync_error)
  const lastSynced = activeAccounts.map((a) => a.last_synced_at).filter(Boolean).sort().slice(-1)[0] || null

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-un1t-text green:text-xl">
              Ads at {user.activeLocation.name || 'this location'}
            </h2>
            {providers.length > 0 && <Tag>{providers.map((p) => (p === 'meta' ? 'Meta' : p)).join(' · ')}</Tag>}
          </div>
          <p className="text-sm text-un1t-subtle">Last 30 days</p>
        </div>
        <AdsRefreshButton locationId={locationId} timezone={zoneOfLocation(user.activeLocation)} lastSyncedAt={lastSynced} />
      </div>

      {erroringAccount && (
        <Notice className="mb-6">
          Ad sync issue on {erroringAccount.provider === 'meta' ? 'Meta' : erroringAccount.provider}:{' '}
          {erroringAccount.last_sync_error}
        </Notice>
      )}

      <AdsKpiStrip kpis={dash.kpis} />

      {dash.perAd.length === 0 ? (
        <EmptyState
          title="No ad data yet"
          description="Connect a Meta ad account in Settings, Integrations, Ads to start seeing spend and bookings here."
        />
      ) : (
        <div className="mt-9 space-y-10">
          <AdsTrendChart data={dash.trend} />
          <Section title="By ad" hint="Cheapest booking first" line={false}>
            <AdsPerAdTable rows={dash.perAd} />
          </Section>
        </div>
      )}

      {/* The €39 trial page's steps (funnel_events, funnel 'trial'): what the ads
          sell now. Shown only where the organisation has a trial page; the key
          gives each studio its own period choice. */}
      {trialSteps.available && (
        <div className="mt-10">
          <AdsTrialStepsPanel key={locationId} locationId={locationId} initial={trialSteps} />
        </div>
      )}

      {/* Funnel drop-off (from funnel_events) — independent of ad-spend data,
          so it renders even before the first insight rows land. */}
      <div className="mt-10">
        <AdsFunnelPanel funnel={funnel} />
      </div>
    </>
  )
}
