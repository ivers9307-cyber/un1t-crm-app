// STRIPERECON.1 — what a Stripe Checkout Session's outcome does to its sale.
//
// Two callers apply a session's state: the Stripe webhook
// (/api/webhooks/stripe) and the reconcile cron (src/lib/stripe-reconcile.js),
// which is the backstop for a webhook that never landed. Both call the
// functions here, so the side effects and their idempotency are the same
// whichever of them settles a sale. A new side effect for a paid Stripe sale
// is added here, never in one caller.
//
// FAILURES THROW. A status write that failed, or a donation whose event row
// could not be read, is not "nothing to do": the function throws, the webhook
// answers non-2xx so Stripe sends the event again, and the cron counts an
// error and retries on a later tick. A compare-and-set that matched no row
// (another observer settled it first) is not a failure, and neither is a
// confirmation email that failed after the settle landed: both return.
//
// WHAT A RETRY REPAIRS. The status marks are compare-and-set and a donation's
// effects are stamp-keyed and run on every observation of a paid row, so a
// retry is safe and finishes a donation. For an entry or a price difference,
// what follows the mark (the confirmation email or gap receipt; the move is
// landed inside markRacePaymentStatus after its write) is run only by the
// observer whose write landed: a crash between the mark and those effects is
// NOT repaired by Stripe's retry or by the cron, which then see a settled row.

import { markRacePaymentStatus } from './race-payments'
import { sendRaceConfirmations, sendGapPaidEmail } from './race-confirmations'
import { GAP_PAYMENT_KIND } from './registration-entry'
import {
  DONATION_COLS, DONATION_EVENT_COLS, markDonationPaymentStatus, runPaidDonationSideEffects,
} from './donation-payments'
import { resolveCharitySettings } from './charity-donations'
import { logWarn } from './log'

const DEFAULT_LOG_MODULE = 'stripe-checkout-settle'
const amountOrNull = (cents) => (Number.isFinite(cents) ? cents : null)

/**
 * A race payment's session is paid (an entry, or a move_gap price difference).
 * markRacePaymentStatus confirms the registration, projects the order and
 * fires the sequences (idempotent); the caller whose compare-and-set landed
 * then sends the entry confirmations, or the gap receipt for a price
 * difference (EVENT-MOVE.5), once.
 *
 * @param {{ db: object, payment: object, amountCents: number|null, logModule?: string }} args
 *   `payment` is the full row from resolveRacePaymentByProviderRef.
 * @returns {Promise<{ applied: object|null }>} applied is null when this call moved nothing
 * @throws when the status write failed
 */
export async function settleStripeRacePayment({ db, payment, amountCents, logModule = DEFAULT_LOG_MODULE }) {
  const result = await markRacePaymentStatus({
    db,
    payment,
    revolutState: 'completed',
    revolutAmount: amountOrNull(amountCents),
  })
  if (result?.error) throw result.error
  if (result?.applied?.status === 'completed' && payment.kind === GAP_PAYMENT_KIND) {
    try {
      await sendGapPaidEmail({ db, paymentId: payment.id })
    } catch (e) {
      logWarn(logModule, 'gap receipt failed', { err: e, paymentId: payment.id })
    }
  } else if (result?.applied?.status === 'completed') {
    try {
      await sendRaceConfirmations({ db, paymentId: payment.id })
    } catch (e) {
      logWarn(logModule, 'race confirmations failed', { err: e, paymentId: payment.id })
    }
  }
  return { applied: result?.applied || null }
}

/**
 * A race payment's session ended with no money taken: `state` is 'cancelled'
 * (the checkout expired) or 'failed' (a delayed payment the bank refused).
 * The state machine leaves an already-paid row alone.
 *
 * @returns {Promise<{ applied: object|null }>}
 * @throws when the status write failed
 */
export async function releaseStripeRacePayment({ db, payment, state }) {
  const result = await markRacePaymentStatus({ db, payment, revolutState: state, revolutAmount: null })
  if (result?.error) throw result.error
  return { applied: result?.applied || null }
}

/**
 * CHARITY.7 — a donation's session is paid. Mark, RE-READ the row (side
 * effects get it as stored, never a guess), then run the stamp-keyed side
 * effects on every observation of a paid row: a Stripe retry reaches here on
 * an already-paid donation and the stamps make the effects idempotent. The
 * event is read whatever its charity switch says now: the money was taken.
 *
 * @param {{ db: object, donation: object, amountCents: number|null, logModule?: string }} args
 *   `donation` is the row from resolveDonationByRef.
 * @returns {Promise<{ changed: boolean }>} whether THIS call moved the row to paid
 * @throws when the event row could not be read or the status write failed
 *   (nothing settled). A failed re-read or side effect AFTER the mark is
 *   logged and returns: the settle landed.
 */
export async function settleStripeDonation({ db, donation, amountCents, logModule = DEFAULT_LOG_MODULE }) {
  const { data: race, error: raceErr } = await db.from('race_events').select(DONATION_EVENT_COLS).eq('id', donation.race_event_id).maybeSingle()
  if (raceErr || !race) {
    logWarn(logModule, 'donation event row unreadable', { donationId: donation.id, err: raceErr })
    throw raceErr || new Error('donation event row missing')
  }
  const marked = await markDonationPaymentStatus({
    db,
    donation,
    providerState: 'completed',
    providerAmount: amountOrNull(amountCents),
    multiplier: resolveCharitySettings(race).match_multiplier,
  })
  const changed = marked?.changed === true
  const { data: fresh, error: readErr } = await db.from('donations').select(DONATION_COLS).eq('id', donation.id).maybeSingle()
  if (readErr || !fresh) {
    logWarn(logModule, 'donation re-read after mark failed', { donationId: donation.id, err: readErr })
    return { changed }
  }
  if (fresh.status === 'paid') {
    try {
      // observerWon: only the caller that flipped the row sends in the first minute.
      await runPaidDonationSideEffects({ db, donation: fresh, race, ipAddress: null, observerWon: changed })
    } catch (e) {
      logWarn(logModule, 'donation paid side effects failed', { err: e, donationId: donation.id })
    }
  }
  return { changed }
}

/**
 * A donation's session ended with no money taken: `state` is 'expired' or
 * 'failed'. An already-paid donation is left alone.
 *
 * @returns {Promise<{ changed: boolean }>}
 * @throws when the status write failed
 */
export async function releaseStripeDonation({ db, donation, state }) {
  const marked = await markDonationPaymentStatus({ db, donation, providerState: state, providerAmount: null })
  return { changed: marked?.changed === true }
}
