'use client'

// MembershipPanel — DASH-MEMBERSHIP.2 (chart reworked in TREND-FLOWS.1).
//
// Business-board membership section: live breakdown KPI cards (read
// from contacts on each load, always current) + a monthly
// sales-vs-cancellations bar chart (sales from subscription-start
// invoices, cancellations from the membership_transitions trigger log
// — see src/lib/membership-flows.js for the definitions and data
// epochs).
//
// Receives already-fetched data from the server page so it stays a thin
// presentation component.

import dynamic from 'next/dynamic'
import { Loading } from '@/components/ui'
import { Figure, Figures, Section, Quiet } from './Report'

// Lazy-load the recharts chart so the ~150KB charting lib is only
// fetched when the section renders, not on every dashboard load.
// ssr:false — the chart is client-only and below the KPI cards anyway.
const MembershipFlowsChart = dynamic(() => import('./MembershipFlowsChart'), {
  ssr: false,
  loading: () => (
    <div style={{ height: 280 }} className="flex items-center justify-center">
      <Loading label="Loading chart" />
    </div>
  ),
})

// 'YYYY-MM-DD' → '29 Jul 2026' for the tracking-start footnote.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
function dateLabel(d) {
  if (typeof d !== 'string' || d.length < 10) return d
  return `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`
}

// A count the source does not give is not a zero.
function countLine(n, words) {
  return n == null ? `Not known how many ${words}` : `${n} ${words}`
}

export function MembershipPanel({ live, flows }) {
  const l = live || {}
  const months = flows?.months
  const hasFlows = Array.isArray(months) && months.length > 0
  // Footnote only while the chart still contains untracked months —
  // once every rendered month postdates the trigger it disappears.
  const hasUntrackedMonths = hasFlows && months.some((m) => m.cancellations == null)

  return (
    <>
      <Section title="Membership">
        <Figures className="pt-4">
          <Figure label="Monthly recurring" value={l.monthly_recurring} hint={countLine(l.active_recurring, 'active subscriptions')} />
          <Figure label="Class packs" value={l.class_packs} hint={countLine(l.dead_packs, 'with no credits left')} />
          <Figure label="Pay-as-you-go" value={l.payg} hint="drop-in credit buyers" />
          <Figure label="Total members" value={l.total_members} hint="all Glofox member records" />
        </Figures>
      </Section>

      <Section title="Membership sales vs cancellations" hint="By month" className="mt-9">
        {hasFlows ? (
          <div className="pt-4">
            <MembershipFlowsChart months={months} />
            {hasUntrackedMonths ? (
              <p className="mt-2 text-sm text-un1t-subtle">
                Cancellation tracking started {dateLabel(flows.cancelTrackingStart)}, so earlier
                months show sales only.
              </p>
            ) : null}
          </div>
        ) : (
          <Quiet>No membership sales or cancellations recorded yet.</Quiet>
        )}
      </Section>
    </>
  )
}
