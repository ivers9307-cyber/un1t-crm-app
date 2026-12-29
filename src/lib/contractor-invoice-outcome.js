// CONTRINV.1 — what a contractor sees and is told about their own invoice.
//
// Richard, 29 Dec 2026: "it should be approved or rejected". A contractor sees
// Waiting, Approved or Rejected and gets one message per decision. How far the
// bill has got in Xero, whether it was already paid, the roster hours and the
// rate we hold are ours: the contractor tells us what we owe, and we check it.
//
// Server only. Kept out of shared/ on purpose: the phone draws the `lifecycle`
// the API sends, so it needs no copy of this.

import { contractorInvoiceLifecycle } from '@shared/contractor-invoice-review'
import { sendInvoiceApprovedEmail, sendInvoiceDeclinedEmail } from '@/lib/contractor-invoice-email'
import { notifyUsersOnce, sendPushOnce } from '@/lib/push-dedup'
import { periodLabel } from '@/lib/contractor-invoices'
import { logAuditEvent } from '@/lib/audit'
import { logError, logWarn } from '@/lib/log'

const CONTRACTOR_LABEL = {
  submitted: { key: 'submitted', label: 'Waiting', tone: 'amber' },
  approved: { key: 'approved', label: 'Approved', tone: 'green' },
  declined: { key: 'declined', label: 'Rejected', tone: 'red' },
  revoked: { key: 'revoked', label: 'Withdrawn', tone: 'slate' },
}

// An allowlist: a column added later is hidden from the contractor until
// somebody decides otherwise.
const CONTRACTOR_FIELDS = [
  'id', 'contractor_id', 'location_id', 'period_start', 'period_end',
  'invoice_amount', 'invoice_number', 'notes', 'submitted_at', 'reviewed_at',
  'approved_at', 'decline_reason', 'revoked_at', 'created_at', 'updated_at',
  'location', 'reviewer',
]

/** The contractor's own copy of their invoice row. */
export function contractorView(inv) {
  const status = inv.status === 'awaiting_accountant_review' ? 'approved' : (inv.status || 'submitted')
  const out = { status, lifecycle: { ...(CONTRACTOR_LABEL[status] || CONTRACTOR_LABEL.submitted) } }
  for (const key of CONTRACTOR_FIELDS) if (inv[key] !== undefined) out[key] = inv[key]
  if (inv.contractor) {
    const { id, full_name, email } = inv.contractor
    out.contractor = { id, full_name, email }
  }
  return out
}

/** The approver's label: the shared one, plus the outcome only this side has. */
export function reviewerLifecycle(inv, queue) {
  if (inv?.already_paid_at) return { key: 'already_paid', label: 'Already paid', tone: 'green' }
  return contractorInvoiceLifecycle(inv, queue)
}

/**
 * What to say when the amount is well off the roster: the hourly figure the
 * invoice works out at beside the rate we hold. It never says which is wrong,
 * because the same gap can be a stale rate or different hours.
 *
 * @param {object|null} figures  selectReviewComparison().primary
 * @returns {string|null}
 */
export function rateNote(figures, invoiced) {
  const hours = Number(figures?.scheduled_hours)
  const amount = Number(invoiced)
  if (!(hours > 0) || !(amount > 0)) return null
  const each = `€${(amount / hours).toFixed(2)} an hour`
  if (figures.hourly_rate == null) {
    return `No hourly rate is set on their profile. This invoice works out at ${each} over the rostered hours.`
  }
  if (!figures.comparison?.significant) return null
  return `This invoice works out at ${each} over the rostered hours; their profile says €${Number(figures.hourly_rate).toFixed(2)}. Check whether the rate is out of date or the hours differ.`
}

/**
 * Tell the contractor the decision: the branded email, and a push. When the
 * email did not go, the push falls back to an email of its own for somebody
 * without the app, so they hear once, not twice and not never. Never throws.
 *
 * @param {'approved'|'declined'} decision
 * @returns {Promise<{ emailed: boolean }>}
 */
export async function tellContractor(db, invoice, decision) {
  const approved = decision === 'approved'
  let emailed = false
  try {
    const sent = await (approved ? sendInvoiceApprovedEmail : sendInvoiceDeclinedEmail)(invoice.id)
    emailed = !sent?.skipped
  } catch (e) {
    logWarn('contractor-invoices', 'decision email failed', { invoiceId: invoice.id, decision, err: e?.message || String(e) })
  }

  const period = periodLabel(invoice.period_start)
  const category = approved ? 'invoice_approved' : 'invoice_declined'
  const reason = (invoice.decline_reason || '').trim()
  const payload = {
    title: approved ? 'Invoice approved' : 'Invoice rejected',
    body: approved
      ? `Your ${period} invoice for €${Number(invoice.invoice_amount).toFixed(2)} has been approved.`
      : `${period}: ${reason.slice(0, 100)}${reason.length > 100 ? '…' : ''}`,
    category,
    emailSubject: `Invoice ${approved ? 'approved' : 'rejected'}: ${period}`,
    data: { type: category, invoice_id: invoice.id },
  }
  try {
    const send = emailed ? sendPushOnce : notifyUsersOnce
    await send(db, `${category}:${invoice.id}:${invoice.reviewed_at || ''}`, [invoice.contractor_id], payload)
  } catch (e) {
    logWarn('contractor-invoices', 'decision push failed', { invoiceId: invoice.id, decision, err: e?.message || String(e) })
  }
  return { emailed }
}

/**
 * Accounts rejected the queue row of a contractor's invoice: the invoice goes
 * back to the contractor as rejected, with the reason, which also frees the
 * month for a new one. Call it after the queue row is written.
 *
 * If the invoice cannot be written the queue row is put back as it was, so the
 * rejection can be pressed again: a rejected row with a live invoice behind it
 * is the dead end this exists to close.
 *
 * @param {object} row  the queue row as read BEFORE the rejection
 * @returns {Promise<{ ok: boolean }>}  ok: false = put back, tell the person
 */
export async function returnInvoiceFromAccounts(db, { row, reason, user, request = null }) {
  if (row.source_type !== 'contractor_invoice' || !row.source_contractor_invoice_id) return { ok: true }
  const { data, error } = await db
    .from('contractor_invoices')
    .update({
      status: 'declined',
      decline_reason: reason,
      reviewed_by: user.id,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', row.source_contractor_invoice_id)
    .eq('location_id', row.location_id)
    .eq('status', 'awaiting_accountant_review')
    .select('id, contractor_id, location_id, period_start, invoice_amount, decline_reason, reviewed_at')
  if (error) {
    const { data: back, error: backErr } = await db
      .from('invoices_queue')
      .update({
        status: row.status,
        rejected_stage: null,
        rejected_at: null,
        reject_reason: null,
        quality_reviewed_at: row.quality_reviewed_at ?? null,
        quality_reviewed_by: row.quality_reviewed_by ?? null,
        data_reviewed_at: row.data_reviewed_at ?? null,
        data_reviewed_by: row.data_reviewed_by ?? null,
      })
      .eq('id', row.id)
      .eq('status', 'rejected')
      .select('id')
    logError('contractor-invoices', 'accounts rejection did not reach the invoice', {
      queueId: row.id, invoiceId: row.source_contractor_invoice_id, err: error.message || String(error),
      putBack: !backErr && !!back?.length,
    })
    return { ok: false }
  }
  // No row: the invoice had already moved on, so there is nobody to tell.
  const declined = data?.[0]
  if (!declined) return { ok: true }

  await tellContractor(db, declined, 'declined')
  await logAuditEvent({
    category: 'business',
    action: 'contractor_invoice.rejected_by_accounts',
    actor: { id: user.id, full_name: user.full_name, email: user.email },
    target: { id: declined.contractor_id, resource: `contractor_invoices/${declined.id}` },
    locationId: declined.location_id,
    details: { queue_id: row.id, reason },
    request,
  })
  return { ok: true }
}
