// GET /api/invoices/[id] — full detail including computed scheduled
// hours + estimated cost for the contractor over the invoice period.
//
// Auth:
//   contractor (self) — can read their own invoice, as contractorView.
//   owner-at-loc / master — can read + see calc.

import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { computeScheduledForPeriod, loadQueueRowsForInvoices } from '@/lib/contractor-invoices'
import { selectReviewComparison } from '@shared/contractor-invoice-review'
import { contractorView, rateNote, reviewerLifecycle } from '@/lib/contractor-invoice-outcome'
import { logWarn } from '@/lib/log'

export const runtime = 'nodejs'

// withAuth only signs the caller in (the same 401); self / owner here / master
// is decided on the invoice below, a refusal the same 404 as a missing row.
export const GET = withAuth({ permission: null, location: false }, async ({ user, db, params }) => {
  const { data: inv, error } = await db
    .from('contractor_invoices')
    .select(`
      *,
      contractor:contractor_id ( id, full_name, email, hourly_rate, employment_type ),
      location:location_id ( id, name ),
      reviewer:reviewed_by ( id, full_name )
    `)
    .eq('id', params?.id)
    .single()
  if (error || !inv) {
    return NextResponse.json({ success: false, error: 'Invoice not found' }, { status: 404 })
  }

  // Auth gate.
  const isSelf = inv.contractor_id === user.id
  const isMaster = user.role === 'master'
  let isOwnerHere = false
  if (!isMaster && !isSelf) {
    const ownerLocations = Object.entries(user.rolesByLocation || {})
      .filter(([, r]) => r === 'owner').map(([loc]) => loc)
    isOwnerHere = ownerLocations.includes(inv.location_id)
    if (!isOwnerHere) {
      // 404 (not 403) so a non-owner can't tell this invoice exists. The
      // self/owner/master tiers above still get through.
      return NextResponse.json({ success: false, error: 'Invoice not found' }, { status: 404 })
    }
  }

  // CONTRINV.1 — the contractor gets their own view and nothing else: no roster
  // figures, no rate, no Xero progress (contractorView is an allowlist).
  const reviewerView = isMaster || isOwnerHere
  if (!reviewerView) {
    return NextResponse.json({
      success: true,
      data: {
        ...contractorView(inv),
        computed_scheduled: null,
        roster_unavailable: false,
        review_comparison: null,
        viewer_role: 'self',
      },
    })
  }

  let computed = null
  let rosterUnavailable = false
  try {
    computed = await computeScheduledForPeriod(db, {
      contractor_id: inv.contractor_id,
      location_id: inv.location_id,
      period_start: inv.period_start,
      period_end: inv.period_end,
    })
  } catch (e) {
    // INVOICEREVIEW.2 — an approved invoice still has its saved
    // snapshot to show, so a live-recompute failure must not 500 the
    // whole detail view. INVOICEHOURS.1 D9 — but it must not be silent
    // either: the reviewer is told the roster could not be read.
    rosterUnavailable = true
    logWarn('invoice-detail', 'live roster recompute failed', { err: e, invoiceId: inv.id })
  }

  // INVOICEREVIEW.2 — after approval the SAVED snapshot is the record;
  // the live recompute is only a secondary "current roster" line when
  // it has drifted. Decision lives in shared/ so web + phone agree.
  const reviewComparison = selectReviewComparison(inv, computed)

  // Honest lifecycle label from the invoices_queue row the approval
  // enqueued — contractor_invoices.status never moves past
  // awaiting_accountant_review on its own.
  const queueFor = await loadQueueRowsForInvoices(db, [inv])
  const lifecycle = reviewerLifecycle(inv, queueFor(inv.id))

  return NextResponse.json({
    success: true,
    data: {
      ...inv,
      computed_scheduled: computed,
      roster_unavailable: rosterUnavailable,
      review_comparison: reviewComparison,
      // Only while there is a decision to make.
      rate_note: inv.status === 'submitted' ? rateNote(reviewComparison?.primary, inv.invoice_amount) : null,
      lifecycle,
      // Convenience flags for the client to render the right view.
      viewer_role: isMaster ? 'master' : 'owner',
    },
  })
})
