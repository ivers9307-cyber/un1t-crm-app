// /dashboard/business — DASH-REBUILD command centre. Each block is an
// async server component in its own Suspense boundary: the shell paints
// immediately, blocks stream as their live queries settle, and one
// failing block renders a compact error cell instead of blanking the
// page (the old all-or-nothing fetch is gone). All-live by design
// (Richard, 2026-07-04) — streaming is the perf counterweight.
import { ESTIMATE_NOTE, amountOrUnavailable } from '@/lib/radar-copy'
import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { fetchFunnelCounts, fetchAdsSummary, fetchTodayOps } from '@shared/dashboard-data'
import { buildNeedsYouRail } from '@/lib/dashboard/business-rail'
import { buildBusinessKpis } from '@/lib/dashboard/business-kpis'
import { adsDayZoneForDisplay } from '@/lib/ads/account-day'
import { membershipReadsFor, supportsRead } from '@/lib/membership/reads'
import { formatCurrency } from '@/components/dashboard/Cards'
import { Aside, Figure, Figures, Section } from '@/components/dashboard/Report'
import { MembershipPanel } from '@/components/dashboard/MembershipPanel'
import {
  BriefingLine, FunnelMini, AdsSummaryPanel, TodayStrip, NeedsYouRail, BlockSkeleton, BlockError,
} from '@/components/dashboard/BusinessBlocks'
import { LabourBlock } from '@/components/dashboard/LabourBlock'
import { canSeeLabour, labourStudiosFor } from '@/lib/labour-month-model'
import { membershipStateForPage, membershipSettingsHref, canManageMembershipSource } from '@/lib/membership/state-for-page'
import MembershipSourceGate from '@/components/MembershipSourceGate'
import { zoneOfLocation } from '@/lib/location-time'

export const dynamic = 'force-dynamic'

// eslint react-hooks/error-boundaries forbids constructing JSX inside a
// try/catch (rendering errors escape the try). So every block does its
// awaits + shaping inside try/catch and returns a plain data object (or
// null on failure); the JSX is built after the try, outside its scope.
async function KpiBriefingBlock({ user, locationId }) {
  const db = createServerClient()
  // DASH-M.1 — the awaits + shaping moved verbatim to
  // src/lib/dashboard/business-kpis.js so /api/dashboard/business (the
  // mobile Business dashboard's data route) computes the SAME numbers.
  // Returns null on failure (its internal try/catch), per the header.
  // W1.M3a — every tile in the row is Glofox-derived (Revenue MTD reads
  // glofox_invoices, In arrears the radar's Overdue count (ARREARSONE.1),
  // Members the membership counts, Churn risk the radar), so at a studio
  // with no membership source the row is four honest-looking zeros. The briefing line stays (pending approvals
  // are source-independent); the row renders only behind the gate. The
  // state is read alongside the numbers (cached 60 s per location).
  // UN1TREAD.3 — numbers or gate is decided by the view-model itself
  // (vm.gate, computed from the same membershipReadsFor result the numbers
  // came from), so the state this page reads for the gate COPY can never
  // disagree with the numbers it shows. The row renders when the source's
  // adapter reads member counts and revenue (Glofox, un1t.online), not when its
  // Glofox-shaped capability flag is true: un1t.online keeps memberships:false
  // (its radars still read Glofox tables) yet supplies these two numbers.
  // Churn risk and In arrears come back null there and read "Not known". A vm with no
  // gate fails closed to the gate copy.
  const [vm, membership] = await Promise.all([
    buildBusinessKpis(db, user, locationId),
    membershipStateForPage(db, locationId),
  ])
  if (!vm) return <BlockError label="Headline numbers" />

  const { revenue, arrearsData, memberCount, churnCount, churnDelta, briefing } = vm
  if (!vm.gate?.showNumbers || !revenue) {
    // The gate copy is drawn from the vm's own state; capability forced false
    // so a state that reads as configured-and-providing elsewhere still draws
    // the "does not provide" copy rather than rendering nothing.
    const gateState = {
      ...membership,
      state: vm.gate?.state ?? membership.state,
      capabilities: { ...(membership.capabilities || {}), memberships: false },
    }
    return (
      <>
        <BriefingLine text={briefing} />
        <MembershipSourceGate
          state={gateState}
          capability="memberships"
          settingsHref={membershipSettingsHref(locationId)}
          canManage={canManageMembershipSource(user, locationId)}
          padding="md"
        />
      </>
    )
  }
  return (
    <>
      <BriefingLine text={briefing} />
      <Figures>
        <Figure label="Revenue MTD" value={formatCurrency(revenue.totalCents / 100)}
          hint={revenue.deltaPct != null ? `${revenue.deltaPct >= 0 ? '+' : ''}${Math.round(revenue.deltaPct)}% vs last month` : `${revenue.paidCount} payments`} />
        <Figure label="Members" value={memberCount}
          hint={memberCount != null ? 'active recurring' : 'membership unavailable'} href="/contacts" />
        <Figure label="Churn risk" value={churnCount}
          hint={churnCount == null ? 'radar unavailable' : (churnDelta > 0 ? `+${churnDelta} this week` : 'high-risk members')}
          tag={churnCount ? { tone: 'apricot', label: 'Needs a look' } : undefined} href="/dashboard/churn-radar" />
        <Figure label="In arrears" value={arrearsData ? amountOrUnavailable(arrearsData.totalCents, { estimated: arrearsData.estimated === true }, (c) => formatCurrency(c / 100)) : null}
          hint={arrearsData
            ? `${arrearsData.memberCount} member${arrearsData.memberCount === 1 ? '' : 's'}${arrearsData.estimated ? `, ${ESTIMATE_NOTE}` : ''}`
            : 'arrears unavailable'}
          danger={arrearsData?.memberCount > 0} href="/dashboard/churn-radar" />
      </Figures>
    </>
  )
}

async function FunnelAdsBlock({ locationId, zone }) {
  const db = createServerClient()
  let data = null
  try {
    const [funnel, ads] = await Promise.all([
      fetchFunnelCounts(db, locationId, undefined, zone),
      // TZ.11c: the 7-day window is in the ad account's zone (account-day.js),
      // NOT the studio's.
      adsDayZoneForDisplay(db, locationId).then((adsZone) => fetchAdsSummary(db, locationId, new Date(), adsZone)),
    ])
    data = { funnel, ads }
  } catch {
    data = null
  }
  if (!data) return <BlockError label="Funnel and ads" />

  const { funnel, ads } = data
  // AdsSummaryPanel / TodayStrip figures render full-digit; the key figures
  // above abbreviate via formatCurrency. Deliberate divergence, do not unify.
  return (
    <div className="grid gap-x-10 gap-y-9 sm:grid-cols-2">
      <Section title="Acquisition funnel" hint="This month">
        {funnel.success ? <FunnelMini funnel={funnel.data} /> : <div className="pt-4"><BlockError label="Funnel" /></div>}
      </Section>
      <Section title="Ads" hint="Last 7 days">
        {ads.success ? <AdsSummaryPanel ads={ads.data} /> : <div className="pt-4"><BlockError label="Ads" /></div>}
      </Section>
    </div>
  )
}

async function MembershipBlock({ user, locationId, zone }) {
  const db = createServerClient()
  // W1.M3a — the trend is a count of MEMBERSHIPS, so without a membership
  // source it is a flat zero. Gated like the KPI row above; the funnel,
  // today and rail blocks are source-independent and stay ungated. The
  // trend queries do not run for a studio that has nothing to count.
  // UN1TREAD.7 — asked ONCE through the seam: the gate copy is drawn from the
  // same answer the numbers would come from (capability forced off, as the
  // studio column does), so a second, separately cached state read can never
  // disagree with it and leave a blank section.
  const reads = await membershipReadsFor(db, locationId)
  if (!(supportsRead(reads, 'membershipCounts') && supportsRead(reads, 'membershipFlows'))) { // UN1TREAD.3: the adapter reads counts + flows, not a capability flag
    const gateState = {
      source: reads.source, state: reads.state, label: reads.label, readError: reads.error,
      missing: reads.missing, capabilities: { ...(reads.capabilities || {}), memberships: false },
    }
    return (
      <MembershipSourceGate
        state={gateState}
        capability="memberships"
        settingsHref={membershipSettingsHref(locationId)}
        canManage={canManageMembershipSource(user, locationId)}
        padding="md"
      />
    )
  }
  let data = null
  try {
    const [live, flows] = await Promise.all([
      reads.reads.membershipCounts(db, locationId),
      reads.reads.membershipFlows(db, locationId, 12, undefined, { zone }),
    ])
    // Falsy counts are a failure too — fall through to the error cell
    // rather than rendering nothing (JSX built after the try per the
    // error-boundaries lint rule; see the file header).
    if (live) data = { live, flows }
  } catch {
    data = null
  }
  if (!data) return <BlockError label="Membership sales" />
  return <MembershipPanel live={data.live} flows={data.flows} />
}

async function TodayBlock({ locationId, locationName, zone }) {
  const db = createServerClient()
  let ops = null
  try {
    const res = await fetchTodayOps(db, locationId, undefined, zone)
    if (!res.success) throw new Error(res.error)
    ops = res.data
  } catch {
    ops = null
  }
  if (!ops) return <BlockError label="Today's operations" />
  return <TodayStrip ops={ops} locationName={locationName} />
}

async function RailBlock({ user, locationId }) {
  const db = createServerClient()
  let rows = null
  try {
    rows = await buildNeedsYouRail(db, user, locationId)
  } catch {
    return <BlockError label="Needs you" />
  }
  return <NeedsYouRail rows={rows} />
}

export default async function BusinessDashboardPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!hasPermission(user, 'dashboard_business')) redirect('/dashboard')
  const locationId = user.activeLocation?.id
  const locationName = user.activeLocation?.name
  // LABOUR.1 — owners only, by ROLE at the active studio (a master too).
  // dashboard_business alone is not enough: an owner can grant it to a
  // manager, and a studio's labour total can be one person's pay.
  const showLabour = canSeeLabour(user)
  const labourStudios = showLabour ? labourStudiosFor(user) : []
  // TZ.11a — every block counts on the active studio's calendar.
  const zone = zoneOfLocation(user.activeLocation)

  return (
    <>
      <Suspense fallback={<BlockSkeleton lines={4} />}>
        <KpiBriefingBlock user={user} locationId={locationId} />
      </Suspense>
      <div className="mt-9 grid gap-9 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-10">
          <Suspense fallback={<BlockSkeleton lines={4} />}>
            <FunnelAdsBlock locationId={locationId} zone={zone} />
          </Suspense>
          <Suspense fallback={<BlockSkeleton lines={5} />}>
            <MembershipBlock user={user} locationId={locationId} zone={zone} />
          </Suspense>
          {showLabour ? (
            <Suspense fallback={<BlockSkeleton lines={5} />}>
              <LabourBlock activeLocationId={locationId} studios={labourStudios} zone={zone} />
            </Suspense>
          ) : null}
          <Suspense fallback={<BlockSkeleton lines={2} />}>
            <TodayBlock locationId={locationId} locationName={locationName} zone={zone} />
          </Suspense>
        </div>
        <Aside className="order-first self-start xl:order-none">
          <Suspense fallback={<BlockSkeleton lines={6} />}>
            <RailBlock user={user} locationId={locationId} />
          </Suspense>
        </Aside>
      </div>
    </>
  )
}
