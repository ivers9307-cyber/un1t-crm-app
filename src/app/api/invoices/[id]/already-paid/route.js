// POST /api/invoices/[id]/already-paid
//
// CONTRINV.1 — the approver says this invoice was paid outside the CRM. It
// leaves the queue as approved, the contractor is told "Approved" like any
// other, and nothing goes to accounts or Xero: approving it the usual way would
// start a second bill for money already sent.

import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { hasPermissionForLocation } from '@/lib/permissions'
import { APPROVAL_CATEGORY_PERMISSION } from '@shared/permissions'
import { computeScheduledForPeriod } from '@/lib/contractor-invoices'
import { tellContractor } from '@/lib/contractor-invoice-outcome'
import { logAuditEvent } from '@/lib/audit'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'

const notFound = () => NextResponse.json({ success: false, error: 'Invoice not found' }, { status: 404 })

// withAuth only signs the caller in; the invoice, the permission at its studio
// (404, never 403) and the status 409 are judged in that order, as in approve.
export const POST = withAuth({ permission: null, location: false }, async ({ user, db, request, params }) => {
  const { data: inv, error: loadErr } = await db
    .from('contractor_invoices')
    .select('id, contractor_id, location_id, period_start, period_end, status')
    .eq('id', params?.id)
    .maybeSingle()
  if (loadErr || !inv) return notFound()
  if (!hasPermissionForLocation(user, inv.location_id, APPROVAL_CATEGORY_PERMISSION.contractor_invoices)) return notFound()
  if (inv.status !== 'submitted') {
    return NextResponse.json({ success: false, error: 'This invoice has already been decided.' }, { status: 409 })
  }

  // The roster figures are saved as approve saves them, and refused the same
  // way when the roster cannot be read.
  let computed
  try {
    computed = await computeScheduledForPeriod(db, {
      contractor_id: inv.contractor_id,
      location_id: inv.location_id,
      period_start: inv.period_start,
      period_end: inv.period_end,
    })
  } catch (e) {
    logError('invoice-already-paid', 'roster read failed; nothing written', { err: e?.message || String(e), invoiceId: inv.id })
    return NextResponse.json(
      { success: false, error: 'Could not read the roster for this period, so nothing was changed. Try again in a moment.' },
      { status: 503 },
    )
  }

  const now = new Date().toISOString()
  const { data: rows, error: updErr } = await db
    .from('contractor_invoices')
    .update({
      status: 'approved',
      already_paid_at: now,
      reviewed_by: user.id,
      reviewed_at: now,
      approved_at: now,
      scheduled_hours_at_review: computed.scheduled_hours,
      estimated_cost_at_review: computed.estimated_cost,
      hourly_rate_at_review: computed.hourly_rate,
    })
    .eq('id', inv.id)
    .eq('status', 'submitted')
    .select('id, contractor_id, location_id, status, period_start, invoice_amount, reviewed_at, already_paid_at')
  if (updErr) {
    logError('invoice-already-paid', 'update failed', { invoiceId: inv.id, err: updErr.message || String(updErr) })
    return NextResponse.json({ success: false, error: 'Could not mark the invoice as paid. Try again.' }, { status: 500 })
  }
  const paid = rows?.[0]
  if (!paid) {
    return NextResponse.json({ success: false, error: 'This invoice has already been decided.' }, { status: 409 })
  }

  const { emailed } = await tellContractor(db, paid, 'approved')
  await logAuditEvent({
    category: 'business',
    action: 'contractor_invoice.already_paid',
    actor: { id: user.id, full_name: user.full_name, email: user.email },
    target: { id: paid.contractor_id, resource: `contractor_invoices/${paid.id}` },
    locationId: paid.location_id,
    request,
  })

  return NextResponse.json({
    success: true,
    data: paid,
    ...(emailed ? {} : { warnings: ['The approval email could not be sent. The contractor sees it when they open Invoices.'] }),
  })
})
