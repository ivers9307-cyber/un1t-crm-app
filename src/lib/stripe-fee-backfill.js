// FEEBACKFILL.1 — Stripe's processing fee for host event payments that
// completed before the fee was recorded (HOSTEARN.1, mig 919).
//
// One page of ONE host's completed (or since refunded) Stripe Connect payments whose
// provider_fee_cents is still NULL, oldest id first. For each, Stripe is asked
// for its own figure (stripe-processing-fee.js: never a percentage):
//
//   dry (the default)  reads the fee and stores NOTHING.
//   dry: false         stores it through recordStripeProcessingFee, the same
//                      writer a live payment uses, which writes only a row
//                      whose fee is still NULL. A repeat is harmless.
//
// The cursor (`after`, a payment id) advances past every row attempted,
// readable or not, so a payment Stripe cannot answer for never stalls the
// run. A page also stops early at its deadline; the caller goes again from
// `next_after`. The answer is ids, counts and amounts: never a name, an email
// address or a phone number.

import { readStripeProcessingFee, recordStripeProcessingFee } from './stripe-processing-fee'

export const FEE_BACKFILL_PAGE_MAX = 100
const DEADLINE_MS = 45_000
const UNREADABLE_IDS_MAX = 20
// A payment refunded in full was still charged a fee, and the earnings ledger
// (host-revenue.js) counts it, so it is filled in too.
const PAID_STATUSES = ['completed', 'refunded']
const COLUMNS = 'id, payment_provider, payment_provider_ref, connected_account_id, currency, amount_cents'

/**
 * @param {object} db  service-role client
 * @param {{ host: { id: string, stripe_connected_account_id?: string|null }, dry?: boolean, limit?: number, after?: string|null, stripe?: object, now?: () => number, deadlineMs?: number }} opts
 */
export async function backfillStripeProcessingFees(db, {
  host, dry = true, limit = FEE_BACKFILL_PAGE_MAX, after = null, stripe = null, now = Date.now, deadlineMs = DEADLINE_MS,
} = {}) {
  const summary = {
    dry: dry !== false,
    outstanding: 0,
    scanned: 0,
    readable: 0,
    written: 0,
    unreadable: 0,
    amount_total_cents: 0,
    fee_total_cents: 0,
    unreadable_ids: [],
    next_after: after || null,
    done: true,
  }
  const accountId = host?.stripe_connected_account_id
  if (!accountId) return summary

  // Every payment of this host still without a fee, whatever the cursor.
  const { count, error: countErr } = await db
    .from('race_payments')
    .select('id', { count: 'exact', head: true })
    .eq('payment_provider', 'stripe_connect')
    .in('status', PAID_STATUSES)
    .eq('connected_account_id', accountId)
    .is('provider_fee_cents', null)
    .gt('amount_cents', 0)
  if (countErr) throw new Error(`fee backfill: outstanding count failed: ${countErr.message}`)
  summary.outstanding = count || 0

  const size = Math.max(1, Math.min(FEE_BACKFILL_PAGE_MAX, Math.trunc(Number(limit)) || FEE_BACKFILL_PAGE_MAX))
  let query = db
    .from('race_payments')
    .select(COLUMNS)
    .eq('payment_provider', 'stripe_connect')
    .in('status', PAID_STATUSES)
    .eq('connected_account_id', accountId)
    .is('provider_fee_cents', null)
    .gt('amount_cents', 0)
  if (after) query = query.gt('id', after)
  const { data, error } = await query.order('id', { ascending: true }).limit(size)
  if (error) throw new Error(`fee backfill: payments read failed: ${error.message}`)
  const rows = data || []

  const startedAt = now()
  let stoppedEarly = false
  for (const payment of rows) {
    if (now() - startedAt >= deadlineMs) { stoppedEarly = true; break }
    summary.scanned += 1
    summary.next_after = payment.id
    const fee = summary.dry
      ? (await readStripeProcessingFee(payment, { stripe })).fee
      : await recordStripeProcessingFee(db, payment, { stripe })
    if (fee === null || fee === undefined) {
      summary.unreadable += 1
      if (summary.unreadable_ids.length < UNREADABLE_IDS_MAX) summary.unreadable_ids.push(payment.id)
      continue
    }
    summary.readable += 1
    if (!summary.dry) summary.written += 1
    summary.amount_total_cents += Number(payment.amount_cents) || 0
    summary.fee_total_cents += fee
  }
  // A full page, or one cut short by the clock, may have more behind it.
  summary.done = !stoppedEarly && rows.length < size
  return summary
}
