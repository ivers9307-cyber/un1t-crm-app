// @ts-check
// HIREFEE.2 — recording Stripe's refunded total on a venue hire fee.
//
// One write, shared by the staff refund route
// (/api/hosts/[id]/hire-fees/[feeId]/refund) and the platform Stripe webhook
// (/api/webhooks/stripe-platform): STRIPE'S RUNNING TOTAL IS THE TRUTH. The
// total refunded on the fee's payment is written as refunded_amount_cents
// (never "what was read plus this amount"), with status `refunded` once it
// reaches amount_cents, in one update guarded by status = 'charged' AND
// refunded_amount_cents < total. So the write only ever RAISES the total: a
// repeat, a redelivered event or one delivered out of order matches nothing,
// and concurrent writers converge on the highest total.
//
// Venue hire fees are charged on the PLATFORM account, so their refund events
// never reach the Connect webhook (/api/webhooks/stripe).

/** The reason recorded for a refund the CRM did not make (made in the Stripe dashboard). */
export const STRIPE_REFUND_REASON = 'Refunded in Stripe'

const WEBHOOK_FEE_COLUMNS = 'id, host_id, amount_cents, status, refunded_amount_cents'

/**
 * Statuses whose payment may succeed (or be recorded) later: a refund on one
 * cannot be recorded yet, so the webhook answers 500 and Stripe retries.
 */
const NOT_YET_SETTLED = new Set(['outstanding', 'charging', 'pending', 'retry_scheduled'])

/**
 * @param {string} what
 * @param {{ code?: string|null } | null} error
 */
const dbError = (what, error) =>
  Object.assign(new Error(`host hire fees: ${what} failed (${error?.code ?? 'no code'})`), { code: error?.code ?? null })

/**
 * Raise one fee's refunded total to `total` (see the header). `extra` is
 * written in the same update, and only when the total rises.
 * @param {import('@/lib/supabase').Db} db
 * @param {{ fee: { id: string, amount_cents: number }, hostId: string, total: number,
 *   extra?: { refunded_at?: string, refunded_by?: string, stripe_refund_id?: string, refund_reason?: string } }} args
 * @returns {Promise<{ row: { status: string, refunded_amount_cents: number } | null, error: any }>}
 *   row: what was written, or null when nothing matched (already at or above
 *   the total, or no longer `charged`); error: the database error, if any.
 */
export async function raiseHireFeeRefundedTotal(db, { fee, hostId, total, extra = {} }) {
  const { data, error } = await db
    .from('host_hire_fees')
    .update({ status: total >= fee.amount_cents ? 'refunded' : 'charged', refunded_amount_cents: total, ...extra })
    .eq('id', fee.id)
    .eq('host_id', hostId)
    .eq('status', 'charged')
    .lt('refunded_amount_cents', total)
    .select('status, refunded_amount_cents')
  if (error) return { row: null, error }
  return { row: data?.[0] ?? null, error: null }
}

/**
 * The platform webhook's charge.refunded: record Stripe's cumulative
 * `amount_refunded` on the fee paid by that PaymentIntent. When this write is
 * the one that raises the total, it stamps refunded_at (now) and sets the
 * reason to STRIPE_REFUND_REASON, whatever reason was on the row; a total that
 * does not rise writes nothing. (A staff refund whose webhook got there first
 * is re-labelled by the staff route's own step 4.) Sends nothing to anyone.
 * Throws on a database error, so the webhook answers 500 and Stripe retries.
 * `not_settled`: the fee is matched but its charge is not recorded yet
 * (outstanding, charging, pending, retry_scheduled); the webhook answers 500
 * so Stripe retries once it is. `not_charged`: waived or skipped, nothing to do.
 * @param {import('@/lib/supabase').Db} db
 * @param {{ paymentIntentId: string, amountRefunded: unknown }} args
 * @returns {Promise<{ outcome: 'no_fee'|'invalid'|'ambiguous'|'not_charged'|'not_settled'|'already_recorded' }
 *   | { outcome: 'recorded', feeId: string, status: string, refunded_amount_cents: number }>}
 */
export async function recordHireFeeRefundFromStripe(db, { paymentIntentId, amountRefunded }) {
  const { data: rows, error } = await db
    .from('host_hire_fees')
    .select(WEBHOOK_FEE_COLUMNS)
    .eq('stripe_payment_intent_id', paymentIntentId)
    .limit(2)
  if (error) throw dbError('fee read by payment', error)
  if (!rows?.length) return { outcome: 'no_fee' }
  // A PaymentIntent belongs to one fee; two rows would be a bug, never guessed between.
  if (rows.length > 1) return { outcome: 'ambiguous' }
  if (typeof amountRefunded !== 'number' || !Number.isInteger(amountRefunded) || amountRefunded < 0) return { outcome: 'invalid' }
  const fee = rows[0]
  if (fee.status !== 'charged') {
    if (fee.status === 'refunded') return { outcome: 'already_recorded' }
    return { outcome: NOT_YET_SETTLED.has(fee.status) ? 'not_settled' : 'not_charged' }
  }
  if (amountRefunded <= (fee.refunded_amount_cents ?? 0)) return { outcome: 'already_recorded' }

  const { row, error: writeErr } = await raiseHireFeeRefundedTotal(db, {
    fee,
    hostId: fee.host_id,
    total: amountRefunded,
    extra: { refunded_at: new Date().toISOString(), refund_reason: STRIPE_REFUND_REASON },
  })
  if (writeErr) throw dbError('refunded total write', writeErr)
  // Nothing matched: another writer recorded this total or more in between.
  if (!row) return { outcome: 'already_recorded' }
  return { outcome: 'recorded', feeId: fee.id, status: row.status, refunded_amount_cents: row.refunded_amount_cents }
}
