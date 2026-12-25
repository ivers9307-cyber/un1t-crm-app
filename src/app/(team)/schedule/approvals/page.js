// /schedule/approvals — owner-only queue of draft rosters that
// need approval (manager publish over budget). Linked from the
// approval-request email and from the schedule.

import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, Calendar } from 'lucide-react'
import { getCurrentUser, getUserLocationIds } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { MANAGER_ROLES } from '@/lib/schemas'
import RosterApprovalActions from '@/components/RosterApprovalActions'
import { EmptyState, PageHeader, Tag } from '@/components/ui'
import { CARD_LINK, CARD_NOTE } from '@/components/approvals/card-styles'
import { LIST, ROW, ROW_WORDS } from '@/components/requests/row-styles'
import { projectPublishImpactBatch } from '@/lib/roster-publish'
import { logWarn } from '@/lib/log'
import { hasPermissionForLocation } from '@/lib/permissions'
import { APPROVAL_CATEGORY_PERMISSION } from '@shared/permissions'

export const dynamic = 'force-dynamic'

// A missing budget is "not set"; a missing cost is "not known". Never 0.
function formatEur(n, missing = 'not known') {
  if (n == null) return missing
  return new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n)
}

export default async function RosterApprovalsPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  // Owner-or-master only — this is the approval gate.
  const isOwner = user.role === 'master' || user.role === 'owner'
  if (!MANAGER_ROLES.includes(user.role) && !isOwner) {
    redirect('/schedule')
  }

  const db = createServerClient()
  const locIds = user.role === 'master'
    ? (user.locations || []).map(l => l.id)
    : getUserLocationIds(user)

  // Fetch all draft rosters at locations the user can see.
  // RLS already filters; we still scope the query as a defence.
  const { data: drafts, error } = await db
    .from('rosters')
    .select(`
      *,
      published_by_profile:published_by(id, full_name, email),
      created_by_profile:created_by(id, full_name, email),
      locations:location_id(id, name, monthly_contractor_budget_eur)
    `)
    .eq('status', 'draft')
    .in('location_id', locIds)
    .order('created_at', { ascending: false })

  if (error) {
    return (
      <div className="px-4 py-5 md:px-8">
        <PageHeader title="Roster approvals" />
        <p role="alert" className={CARD_NOTE.bad}>Failed to load approvals: {error.message}</p>
      </div>
    )
  }

  // ROSTER-FIX.4 — the overrun the owner is asked to sign off has to be the
  // overrun as it stands NOW. `projected_contractor_eur` and
  // `budget_at_publish_eur` are a snapshot taken the moment the manager hit
  // publish; every assignment added, dropped or re-timed since (and every
  // other period published into the same month) moved the real number, so
  // the card was quoting a figure that could be days stale. Re-project per
  // draft against live data instead, and fall back to the stored snapshot
  // only if the projection throws — a stale number beats an error page.
  // ROSTERTIDY.1 — one batch, not one full context load per draft: the
  // location's blocks, rates and leave are read once for the span every draft
  // touches, and each draft is judged by the same pure function the single
  // projection uses. The batch never throws; a per-draft failure comes back as
  // `impact: null` and falls back to the snapshot exactly as before.
  let projections = (drafts || []).map(() => ({ impact: null, error: null }))
  try {
    projections = await projectPublishImpactBatch(db, (drafts || []).map((d) => ({
      locationId: d.location_id,
      periodStart: d.period_start,
      periodEnd: d.period_end,
    })))
  } catch (e) {
    projections = (drafts || []).map(() => ({ impact: null, error: e }))
  }
  const impacts = (drafts || []).map((d, i) => {
    const impact = projections[i]?.impact || null
    if (!impact) {
      logWarn('schedule/approvals', 'live impact failed; using stored snapshot', { roster_id: d.id, err: projections[i]?.error?.message })
    }
    return impact
  })
  const impactByRosterId = Object.fromEntries((drafts || []).map((d, i) => [d.id, impacts[i]]))

  return (
    <div className="max-w-5xl px-4 py-5 md:px-8">
      <Link href="/schedule" className={`mb-3 gap-1.5 text-sm ${CARD_LINK}`}>
        <ArrowLeft size={16} aria-hidden="true" /> Back to Schedule
      </Link>
      <PageHeader
        title="Roster approvals"
        context="Drafts published over the monthly contractor budget that need an owner's sign-off."
      />

      {(!drafts || drafts.length === 0) ? (
        <EmptyState icon={<Calendar size={24} />} title="No approvals waiting" description="All published rosters are within budget." />
      ) : (
        <ul className={LIST}>
          {drafts.map(d => {
            const impact = impactByRosterId[d.id]
            const isLive = impact != null
            const overrun = isLive ? impact.overrunEur : (d.projected_contractor_eur || 0) - (d.budget_at_publish_eur || 0)
            const requesterRoleAtLocation = d.created_by_profile?.full_name || 'Someone'
            // BUDGETAPPROVE.1 — the SAME gate the approve route enforces, at the
            // roster's location. It read the active-studio role before, so an
            // owner of this studio browsing from another studio saw no button.
            const canApprove = hasPermissionForLocation(user, d.location_id, APPROVAL_CATEGORY_PERMISSION.rosters)
            return (
              <li key={d.id} className={ROW}>
                <div className={ROW_WORDS}>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <h2 className="text-base font-semibold text-un1t-text">
                      {d.locations?.name || 'Location'}, {d.period_start} to {d.period_end}
                    </h2>
                    {overrun > 0 && <Tag tone="rose">{formatEur(overrun)} over budget</Tag>}
                  </div>
                  <div className="text-sm text-un1t-text">
                    {isLive ? (
                      <>Projected {formatEur(impact.monthProjectedTotalEur)}, monthly budget {formatEur(impact.monthlyBudgetEur, 'not set')}</>
                    ) : (
                      // ROSTER-FIX.4 — the two figures are not the same
                      // quantity. Live, it is the whole MONTH's projected
                      // total; the stored fallback `projected_contractor_eur`
                      // is only THIS PERIOD (see the publish route's insert),
                      // so rendering it under the month-total label understated
                      // the month by every other period already published into
                      // it — and read as if the overrun had shrunk.
                      <>This period projected {formatEur(d.projected_contractor_eur)}, monthly budget {formatEur(d.budget_at_publish_eur, 'not set')}, as submitted</>
                    )}
                  </div>
                  <div className="text-sm text-un1t-subtle">Submitted by {requesterRoleAtLocation}</div>
                  {/* ROSTER-FIX.4 — gated on a budget EXISTING. With no
                      monthly budget set, projectPublishImpact reports
                      overrunEur 0 by definition (there is nothing to be over),
                      so an un-budgeted location claimed every draft was "now
                      within budget" — a reassurance about a limit nobody
                      has set. */}
                  {isLive && impact.monthlyBudgetEur != null && overrun <= 0 && (
                    <div className="text-sm text-tone-mint-ink">
                      Now within budget: the month has moved since this was submitted.
                    </div>
                  )}
                  {/* BUDGETAPPROVE.1 — a period across a month boundary is
                      judged per month, so show each month's own total. */}
                  {isLive && impact.months?.length > 1 && (
                    <ul className="space-y-0.5 text-sm text-un1t-subtle">
                      {impact.months.map((m) => (
                        <li key={m.monthStart}>
                          {m.monthStart.slice(0, 7)}: this period {formatEur(m.periodProjectedEur)}, month {formatEur(m.monthProjectedTotalEur)}
                          {m.monthlyBudgetEur != null && <> of {formatEur(m.monthlyBudgetEur)}</>}
                          {m.overrunEur > 0 && <span className="font-medium text-un1t-danger"> ({formatEur(m.overrunEur)} over)</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {d.notes && <p className="break-words text-sm text-un1t-subtle">&ldquo;{d.notes}&rdquo;</p>}
                </div>
                <RosterApprovalActions rosterId={d.id} canApprove={canApprove} />
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
