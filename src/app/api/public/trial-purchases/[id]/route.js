// GET /api/public/trial-purchases/[id] — PAIDTRIAL.1: public, read-only status
// of one trial purchase for the page's checkout and confirming states to poll.
// Display-safe fields only. While the payment is pending it re-checks the
// provider (rate-capped per purchase) so the UI can advance before the webhook
// lands; a settled payment releases the row and nudges the worker.
// TRIALSTUDIO.7 — a Hatch Street (un1t_online) row is never re-checked here
// (canRecheck names the CRM's own providers): the process-trial-purchases
// cron settles it off the un1t.online mirror, and it has no CRM checkout.
import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase'
import { paymentsFor } from '@/lib/payments'
import { markTrialPurchasePaymentStatus } from '@/lib/trial-purchase-payments'
import { alertTrialSale } from '@/lib/sale-alert-sources'
import { ringSaleAfterResponse } from '@/lib/sale-alert'
import { trialPurchasePublicState } from '@/lib/paid-trial'
import { trialCheckoutUsable } from '@/lib/trial-checkout-window'
import { un1tRetryGate } from '@/lib/trial-purchase-un1t-resume'
import { publishQueuePush, TRIAL_PURCHASES_WORKER_PATH } from '@/lib/qstash'
import { checkRateLimit } from '@/lib/rate-limit'
import { logWarn } from '@/lib/log'
import { formatInZone, getLocationZone, DEFAULT_TZ } from '@/lib/location-time'

export const runtime = 'nodejs'

// TRIALLEAK.1 — `resumable`: the row is still awaiting payment on the CRM's own
// embedded checkout and its order is still payable (trialCheckoutUsable, off
// created_at), so the page can put the checkout back in front of a buyer whose
// browser reloaded, instead of waiting on a payment that was never made.
// HATCHTRACK.1 — `retryable`: a Hatch Street row still awaits payment, shows
// no payment in the mirror and can be sent back to un1t.online's checkout
// (POST …/[id]/checkout; un1tRetryGate). The two
// un1t.online ids are read to judge that and are never returned; nor is
// anything that names the buyer (no name, email, phone or `attribution`,
// which holds their IP address and user agent until the Purchase is sent).
// CLASSFIRST.1 — class_name / class_starts_at / location_id: the class the
// buyer picked, labelled below on the studio's clock for the done screen.
// TRIALHAND.1 — `grant` is read for one thing, whether a person marked the
// trial granted by hand (grant.manual), and is never returned: only the
// automatic grant books the picked class, so a hand grant names none.
const COLS = 'id, status, payment_status, payment_provider, payment_provider_ref, payment_checkout_token, payment_checkout_url, amount_cents, currency, product_name, duration_days, connected_account_id, location_id, class_name, class_starts_at, created_at, un1t_user_id, un1t_product_id, "grant"'

// The public class shape's labels (public-classes.js shapeAt), so the done
// screen's class line reads exactly as the tile did. Display only: an
// unreadable zone labels in DEFAULT_TZ rather than failing the poll.
const DAY_LABEL_OPTS = Object.freeze({ weekday: 'short', day: 'numeric', month: 'short' })
const TIME_OPTS = Object.freeze({ hour: '2-digit', minute: '2-digit', hour12: false })
async function chosenClassOf(db, row) {
  if (!row?.class_name || !row?.class_starts_at) return null
  // A grant by hand queued no booking: the page must not promise the class.
  if (row.grant && typeof row.grant === 'object' && row.grant.manual === true) return null
  const d = new Date(row.class_starts_at)
  if (isNaN(d.getTime())) return null
  const zone = await getLocationZone(db, row.location_id).catch(() => DEFAULT_TZ)
  return { name: row.class_name, day_label: formatInZone(d, zone, DAY_LABEL_OPTS, 'en-IE'), time: formatInZone(d, zone, TIME_OPTS, 'en-GB') }
}

export async function GET(_request, props) {
  const { id } = await props.params
  const db = createServerClient()
  const { data, error } = await db.from('trial_purchases').select(COLS).eq('id', id).maybeSingle()
  if (error || !data) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })

  let row = data
  const canRecheck = row.payment_status === 'pending'
    && (row.payment_provider === 'revolut' || row.payment_provider === 'stripe_connect')
    && row.payment_provider_ref
  const recheckAllowed = canRecheck
    ? (await checkRateLimit(db, `tppoll:${id}`, { max: 20, windowMs: 5 * 60_000 })).allowed
    : false
  if (recheckAllowed) {
    try {
      const norm = await paymentsFor(row.payment_provider).getPayment(row.payment_provider_ref, { connectedAccountId: row.connected_account_id || null })
      if (norm) {
        const { released } = await markTrialPurchasePaymentStatus({ db, purchase: row, providerState: norm.state, providerAmount: Number.isFinite(norm.amountCents) ? norm.amountCents : null })
        if (released) {
          try { await publishQueuePush({ path: TRIAL_PURCHASES_WORKER_PATH, body: { id: row.id }, deduplicationId: `trial-purchase-${row.id}` }) } catch { /* queue is the guarantee */ }
          // SALEALERT.1 — the first paid transition: ring the studio's owners and
          // managers. COLS never names the buyer (this route is anonymous), so the
          // push reads who it was fresh, server-side only.
          let buyer = null
          try {
            const { data: b, error: buyerErr } = await db.from('trial_purchases').select('contact_id, first_name, customer_name').eq('id', row.id).maybeSingle()
            if (buyerErr) logWarn('trialbuy-poll', 'buyer unreadable for the sale push', { code: buyerErr.code ?? null })
            buyer = b
          } catch { /* the push goes without a name; never fails the poll */ }
          ringSaleAfterResponse(() => alertTrialSale(db, { ...row, ...buyer }, { paidAmountCents: Number.isFinite(norm.amountCents) ? norm.amountCents : null }))
        }
        const { data: fresh } = await db.from('trial_purchases').select(COLS).eq('id', id).maybeSingle()
        if (fresh) row = fresh
      }
    } catch (e) { logWarn('trialbuy-poll', 're-check failed', { err: e }) }
  }

  // HATCHTRACK.1 — may the page offer "Continue to payment"? Only when the
  // row still awaits payment, its newest checkout was minted with the paid=1
  // return (else a paid buyer's return looks the same as an unpaid one), and
  // the mirror holds no payment since the row was made. A read that fails is
  // false: the page keeps its being-confirmed screen. The POST checks again,
  // with un1t.online's live credits ledger as well.
  const retryable = row.payment_provider === 'un1t_online' ? (await un1tRetryGate(db, row)).ok : false

  return NextResponse.json({ success: true, data: {
    id: row.id,
    paid: row.payment_status === 'paid',
    state: trialPurchasePublicState(row),
    purchase_status: row.status,
    payment_status: row.payment_status,
    resumable: trialCheckoutUsable(row),
    retryable,
    checkout: row.payment_provider === 'un1t_online'
      ? null
      : { provider: row.payment_provider, token: row.payment_checkout_token, url: row.payment_checkout_url },
    amount_cents: row.amount_cents, currency: row.currency, product_name: row.product_name, duration_days: row.duration_days,
    class: await chosenClassOf(db, row),
  } })
}
