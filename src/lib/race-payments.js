// race-payments — UN1T race payment lifecycle (mig 084).
//
// DELIBERATELY SEPARATE from the cars deposit flow. UN1T (gym + races) and CCF Autos (cars) are
// different businesses; their payment surfaces and receipts should
// not share code paths even though they both happen to use Revolut
// Merchant under the hood.
//
// What this module owns:
//   - createRacePayment()    — insert a race_payments row + a
//     Revolut order, store both ids
//   - markRacePaymentStatus() — apply a webhook-driven state change
//   - resolveRacePaymentByProviderRef() — webhook lookup
//
// What this module deliberately does NOT do:
//   - Talk to cars.* tables. Ever.
//   - Reuse cars-deposit copy. Race confirmations live in
//     src/lib/race-confirmations.js with their own copy + branding.
//
// The Revolut HTTP client (src/lib/revolut.js) is the only shared
// piece — it's a generic transport layer with no domain knowledge.
// If a future phase needs per-business credentials (different
// merchant accounts), this module is where the env-var indirection
// would land.

import { paymentsFor } from './payments'
import { resolveEntryPolicy } from './entry-policy'
import { isoDurationFromHours } from './revolut-order-fields'
import {
  resolveEventHost,
  resolvePaymentProvider,
  entryCharge,
  hostCanTakePayments,
  PROVIDER_STRIPE_CONNECT,
} from './event-hosts'
import { syncOrderFromRacePayment } from './orders'
import { emitEvent, applyTagRules, EVENT_TYPES } from './contact-events'
import { triggerSequencesForOrderStatus, triggerSequencesForRaceRegistered } from './sequences'
import { releasePromoForEntry } from './promo-codes'
import { addEventAttendeesToHostList } from './host-contact-list'
import { logWarn, logError } from './log'
import { GAP_PAYMENT_KIND, completeGapPayment } from './race-gap-payment'
import { runRacePaymentCompletedEffects } from './race-payment-completed'
import { recordStripeProcessingFee } from './stripe-processing-fee'
import { after } from 'next/server'

/**
 * Resolve which Revolut credentials to use for race payments. For
 * v1 we share the merchant account with cars (REVOLUT_API_KEY); the
 * env var indirection here exists so we can split later by setting
 * REVOLUT_RACE_API_KEY without touching call sites.
 *
 * Side note: the actual key resolution lives inside src/lib/revolut.js
 * via getConfig(). This function is the future hook for swapping in
 * per-domain credentials by temporarily setting process.env at
 * call time. We don't need it yet — both businesses share one
 * merchant account today — so it's just a comment-marker for now.
 */

/**
 * Create a pending race_payments row and a corresponding Revolut
 * order. Returns the inserted row + Revolut handle so the caller
 * (the public register route) can return checkout details to the
 * widget.
 *
 * If amount_cents is 0, no Revolut order is created — the row is
 * inserted with status='completed' immediately (free entry, e.g.
 * members-only race with member_fee_cents=NULL).
 *
 * @param {object} args
 * @param {SupabaseClient} args.db          service-role client
 * @param {object} args.race                race_events row (id, name, payment_currency)
 * @param {object} args.registration        race_registrations row (id, contact_id)
 * @param {object} args.captain             { name, email, phone }
 * @param {object} args.pricing             output of computeTeamPricing
 * @param {string} args.returnUrl           where Revolut sends the buyer post-payment
 * @param {{ metadata?: object, startSequences?: boolean }} [args.freeEntry]
 *   HOSTTOOLS.1 — read by the free path only, for an entry a host added by
 *   hand: `metadata` is stored on the payment row (how a report tells a comp
 *   from a free booking), and `startSequences: false` leaves the
 *   order_completed sequences unstarted. Absent, the free path is unchanged.
 * @param {object|null} [args.paymentMetadata]
 *   W19b — read by the PAID path only: stored as the payment row's `metadata`
 *   (a staff walk-up: `{ walk_up: true, created_by: <staff profile id>, over_capacity: boolean|null }`). Absent, nothing is stored.
 * @returns {Promise<{
 *   payment: object,
 *   checkout: { token: string|null, url: string|null, free: boolean }
 * }>}
 */
export async function createRacePayment({ db, race, registration, captain, pricing, returnUrl, cancelUrl, freeEntry = null, paymentMetadata = null }) {
  const amount = Number(pricing?.total_cents || 0)
  const currency = race?.payment_currency || 'EUR'

  // Free entry — no Revolut round-trip.
  if (amount <= 0) {
    const { data: row, error } = await db
      .from('race_payments')
      .insert({
        race_event_id: race.id,
        race_registration_id: registration.id,
        contact_id: registration.contact_id || null,
        contact_email: captain.email,
        contact_phone: captain.phone || null,
        contact_name: captain.name || null,
        amount_cents: 0,
        currency,
        member_count: pricing.member_count,
        non_member_count: pricing.non_member_count,
        member_fee_cents: pricing.member_fee_cents,
        non_member_fee_cents: pricing.non_member_fee_cents,
        status: 'completed',
        payment_provider: 'free',
        completed_at: new Date().toISOString(),
        // HOSTTOOLS.1 — an entry added by hand says so on its payment row.
        ...(freeEntry?.metadata ? { metadata: freeEntry.metadata } : {}),
      })
      .select('*')
      .single()
    if (error) throw new Error(`race_payments insert failed: ${error.message}`)
    // The free payment row is committed; a failed confirm is logged, never
    // thrown (the entry would otherwise sit on pending_payment unseen).
    const { error: freeRegErr } = await db.from('race_registrations')
      .update({ active_payment_id: row.id, status: 'confirmed' })
      .eq('id', registration.id)
    if (freeRegErr) {
      logError('race-payments', 'free entry recorded but the registration was NOT confirmed; confirm it by hand', { err: freeRegErr, paymentId: row.id, registrationId: registration.id })
    }
    // HOST-EMAIL.1 — the registration just confirmed: sync this event's
    // attendees into the host's contact list. Fire-and-forget with its own
    // catch — list upkeep must never affect the payment response.
    try {
      await addEventAttendeesToHostList(db, race.id)
    } catch (e) {
      logError('race-payments', 'host contact list sync (free entry) failed', { err: e })
    }
    // Project into orders + emit lifecycle events (mig 085).
    // Best-effort — orders/events failures must not break the
    // payment write that's already committed.
    try {
      await syncOrderFromRacePayment({ db, payment: row })
      await emitEvent({
        db,
        eventType: EVENT_TYPES.RACE_REGISTERED,
        contactEmail: captain.email,
        contactId: registration.contact_id || null,
        locationId: race.location_id,
        sourceType: 'race_registration',
        sourceId: row.id,
      })
      await emitEvent({
        db,
        eventType: EVENT_TYPES.ORDER_COMPLETED,
        contactEmail: captain.email,
        contactId: registration.contact_id || null,
        locationId: race.location_id,
        sourceType: 'race_registration',
        sourceId: row.id,
        metadata: { amount_cents: 0, free: true },
      })
      if (registration.contact_id) {
        await applyTagRules({ db, contactId: registration.contact_id })
        // Free entry → fire order_completed sequence trigger (Tier 1A).
        // HOSTTOOLS.1 — not for an entry added by hand with "email them" off.
        if (freeEntry?.startSequences !== false) await triggerSequencesForOrderStatus({
          contactId: registration.contact_id,
          locationId: race.location_id,
          status: 'completed',
          sourceType: 'race_registration',
          orderId: row.id,
        })
      }
    } catch (e) {
      logWarn('race-payments', `orders/events sync (free) failed`, { err: e })
    }
    return { payment: row, checkout: { token: null, url: null, free: true } }
  }

  // Paid entry — resolve the host (payee) → processor → per-ticket booking fee.
  // Internal/UN1T events (no host) settle through Revolut exactly as before;
  // third-party-hosted events take a DIRECT charge on the host's Stripe
  // connected account, with the flat booking fee added on top as the
  // application fee. All order creation flows through the payments dispatcher.
  const host = await resolveEventHost(db, race)
  const providerName = resolvePaymentProvider(host) // 'revolut' | 'stripe_connect'
  if (providerName === PROVIDER_STRIPE_CONNECT && !hostCanTakePayments(host)) {
    throw new Error("This event host hasn't finished connecting their Stripe account — payments can't be taken yet.")
  }
  // entryCharge: the fee on every seat of a paid order (0 for internal/Revolut);
  // the customer pays ticket + booking fee. The promo preview uses the same sum.
  const { applicationFeeCents: applicationFee, chargeCents: chargeAmount } = entryCharge(host, pricing)

  const created = await paymentsFor(providerName).createPayment({
    amountCents: chargeAmount,
    currency,
    description: `${race.name} — race entry`,
    returnUrl,
    cancelUrl,
    metadata: {
      race_event_id: race.id,
      race_registration_id: registration.id,
      domain: 'un1t_race', // disambiguates from cars in the shared webhook stream
    },
    idempotencyKey: registration.id, // re-issuing for the same registration is safe
    // REVPAY.7 — captain, our registration id (the payment row does not exist
    // yet), and the event on the statement. The order must outlive the place it
    // pays for: an unpaid entry holds its place for the event's unpaid_hold_hours
    // (48 h by default, resolveEntryPolicy) and a returning buyer is resumed on
    // this order, so the pending expiry is that hold, not a checkout timer.
    customer: { email: captain.email, fullName: captain.name },
    merchantReference: `race:${registration.id}`,
    statementDescriptorSuffix: race.name,
    expirePendingAfter: isoDurationFromHours(resolveEntryPolicy(race).unpaid_hold_hours),
    connectedAccountId: host?.stripe_connected_account_id || null,
    applicationFeeCents: applicationFee,
  })

  const { data: row, error } = await db
    .from('race_payments')
    .insert({
      race_event_id: race.id,
      race_registration_id: registration.id,
      contact_id: registration.contact_id || null,
      contact_email: captain.email,
      contact_phone: captain.phone || null,
      contact_name: captain.name || null,
      amount_cents: chargeAmount,
      currency,
      member_count: pricing.member_count,
      non_member_count: pricing.non_member_count,
      member_fee_cents: pricing.member_fee_cents,
      non_member_fee_cents: pricing.non_member_fee_cents,
      status: 'pending',
      payment_provider: providerName,
      payment_provider_ref: created.providerRef,
      payment_checkout_token: created.checkoutToken || null,
      payment_checkout_url: created.checkoutUrl || null,
      connected_account_id: host?.stripe_connected_account_id || null,
      application_fee_cents: applicationFee || null,
      net_to_host_cents: providerName === PROVIDER_STRIPE_CONNECT ? amount : null,
      // W19b — a walk-up says so on its payment row (metadata.walk_up).
      ...(paymentMetadata ? { metadata: paymentMetadata } : {}),
    })
    .select('*')
    .single()
  if (error) throw new Error(`race_payments insert failed: ${error.message}`)

  // The payment row is committed; a lost pointer is logged, never thrown
  // (the caller still has the checkout to hand the buyer).
  const { error: activeErr } = await db.from('race_registrations')
    .update({ active_payment_id: row.id })
    .eq('id', registration.id)
  if (activeErr) {
    logError('race-payments', 'active_payment_id NOT written for a new entry payment', { err: activeErr, paymentId: row.id, registrationId: registration.id })
  }

  // Project into orders + emit lifecycle events (mig 085). The
  // race_payments row is already committed, so any failure here is
  // logged-and-ignored.
  try {
    await syncOrderFromRacePayment({ db, payment: row })
    await emitEvent({
      db,
      eventType: EVENT_TYPES.ORDER_CREATED,
      contactEmail: captain.email,
      contactId: registration.contact_id || null,
      locationId: race.location_id,
      sourceType: 'race_registration',
      sourceId: row.id,
      metadata: { amount_cents: amount, currency },
    })
    await emitEvent({
      db,
      eventType: EVENT_TYPES.RACE_REGISTERED,
      contactEmail: captain.email,
      contactId: registration.contact_id || null,
      locationId: race.location_id,
      sourceType: 'race_registration',
      sourceId: row.id,
    })
    if (registration.contact_id) {
      await applyTagRules({ db, contactId: registration.contact_id })
    }
  } catch (e) {
    logWarn('race-payments', `orders/events sync (paid) failed`, { err: e })
  }

  return {
    payment: row,
    checkout: {
      token: created.checkoutToken || null,
      url: created.checkoutUrl || null,
      free: false,
      provider: providerName,
    },
  }
}

/**
 * Webhook + return-page lookup: find the race_payments row by its
 * provider reference. Returns the row + the parent race_event for
 * convenience.
 *
 * @param {SupabaseClient} db
 * @param {string} providerRef  Revolut order id (uuid string)
 */
export async function resolveRacePaymentByProviderRef(db, providerRef, { throwOnError = false } = {}) {
  if (!providerRef) return null
  const { data, error } = await db
    .from('race_payments')
    .select(`
      *,
      race:race_event_id ( id, name, slug, location_id, race_date, payment_currency,
        locations:location_id ( id, name ) )
    `)
    .eq('payment_provider_ref', providerRef)
    .maybeSingle()
  // REVPAY.1 — throwOnError: a failed read throws instead of reading as "no
  // row", so the Revolut webhook can defer rather than drop the payment.
  if (error && throwOnError) throw error
  return data || null
}

/**
 * Apply a state change driven by a Revolut webhook. Idempotent —
 * callers can fire this for every retry without double-completing.
 * Returns { applied: object|null, state_changed: boolean, error? }. `error` is
 * set only when the status write itself failed (REVPAY.1: the Revolut webhook
 * defers on it instead of reading it as "nothing to do").
 *
 * @param {object} args
 * @param {SupabaseClient} args.db
 * @param {object} args.payment    full race_payments row (from resolve...)
 * @param {string} args.revolutState  lowercased Revolut order.state
 * @param {number|null} args.revolutAmount  Revolut order.amount (minor units)
 */
export async function markRacePaymentStatus({ db, payment, revolutState, revolutAmount }) {
  // 'refunded' is TERMINAL (HOST-PORTAL.7). Refunds are written by the staff
  // refund route / charge.refunded webhook, never through this state machine —
  // a late checkout.session.completed retry (or the buyer revisiting the
  // return page) must not resurrect a refunded payment to 'completed' and
  // re-fire the completed side-effects (confirmation emails, sequences).
  if (payment?.status === 'refunded') {
    return { applied: null, state_changed: false }
  }

  const updates = {}
  const nowIso = new Date().toISOString()

  switch (revolutState) {
    case 'completed':
      if (payment.status !== 'completed') {
        updates.status = 'completed'
        updates.completed_at = payment.completed_at || nowIso
      }
      // Defensive — record the actual captured amount in case it
      // diverged from what we requested (currency rounding etc).
      if (Number.isFinite(revolutAmount) && revolutAmount !== payment.amount_cents) {
        updates.amount_cents = revolutAmount
      }
      break
    case 'failed':
      if (payment.status !== 'failed') {
        updates.status = 'failed'
        updates.failed_at = payment.failed_at || nowIso
      }
      break
    case 'cancelled':
      if (payment.status !== 'abandoned') {
        updates.status = 'abandoned'
        updates.abandoned_at = payment.abandoned_at || nowIso
      }
      break
    default:
      // Transient (pending / processing / authorised) — don't touch.
      return { applied: null, state_changed: false }
  }

  if (Object.keys(updates).length === 0) {
    return { applied: null, state_changed: false }
  }

  // Compare-and-set on the status this caller judged: a webhook and the
  // return-page refresh can race, and only the one whose write lands may run
  // the side effects (confirmations, a move settled, a receipt). Zero rows =
  // someone else moved it first, so this caller applies nothing.
  const { data: written, error: writeErr } = await db
    .from('race_payments')
    .update(updates)
    .eq('id', payment.id)
    .eq('status', payment.status)
    .select('id')
  if (writeErr) {
    logError('race-payments', 'payment status write failed; nothing applied', { err: writeErr, paymentId: payment.id, from: payment.status, to: updates.status || null })
    return { applied: null, state_changed: false, error: writeErr }
  }
  if (!Array.isArray(written) || written.length === 0) {
    return { applied: null, state_changed: false }
  }

  // KEEP THIS BLOCK HERE: directly after the compare-and-set write above (so
  // only the caller whose write landed asks Stripe) and BEFORE the gap branch
  // below (which returns, and a price difference has a processing fee too).
  // HOSTEARN.1 — a Stripe payment just completed: record what Stripe took for
  // processing it, off the response path. It never throws and never blocks
  // the completion; an unread fee stays NULL ("not recorded").
  if (updates.status === 'completed' && payment.payment_provider === PROVIDER_STRIPE_CONNECT) {
    await runAfterResponse(() => recordStripeProcessingFee(db, { ...payment, ...updates }))
  }

  // EVENT-MOVE.5 — a PRICE DIFFERENCE landed, not an entry. It settles the
  // move and nothing else: the entry is already confirmed, its people are
  // already on the host's list, its tags and sequences already ran. (Failed
  // and abandoned gap payments take the generic path below, unchanged.)
  if (payment.kind === GAP_PAYMENT_KIND && updates.status === 'completed') {
    return completeGapPayment({ db, payment, updates, nowIso })
  }

  // Roll the registration's status forward when the payment lands.
  if (updates.status === 'completed' && payment.race_registration_id) {
    // Zero rows is normal (already confirmed, or an operator edit stands).
    // The payment is committed, so a failed write is logged, never thrown.
    const { data: confirmedRows, error: regErr } = await db.from('race_registrations')
      .update({ status: 'confirmed' })
      .eq('id', payment.race_registration_id)
      .eq('status', 'pending_payment') // don't clobber operator edits
      .select('id')
    if (regErr) {
      logError('race-payments', 'payment completed but the registration was NOT confirmed; confirm it by hand', { err: regErr, paymentId: payment.id, registrationId: payment.race_registration_id })
    }
    // EVENTSEQ.1 — the entry is confirmed HERE, so the race_registered
    // follow-up starts here and not at registration (someone who never paid
    // used to get it). Only the write that moved the row from pending_payment
    // starts it: a webhook and the status page cannot both, an entry staff
    // confirmed by hand was started by that route, and an entry cancelled
    // meanwhile starts nothing. Best-effort; never fails the payment.
    if (Array.isArray(confirmedRows) && confirmedRows.length > 0) {
      try {
        await triggerSequencesForRaceRegistered(payment.race_registration_id)
      } catch (e) {
        logWarn('race-payments', 'race_registered trigger failed after the payment confirmed the entry', { err: e, registrationId: payment.race_registration_id })
      }
    }
    // HOST-EMAIL.1 — registration confirmed by the payment: sync the host's
    // contact list. Fire-and-forget with its own catch — never affects the
    // webhook/state-machine response. (Re-running is safe: ignoreDuplicates.)
    try {
      await addEventAttendeesToHostList(db, payment.race_event_id)
    } catch (e) {
      logError('race-payments', 'host contact list sync (payment completed) failed', { err: e })
    }
  }

  // EVENTSEQ.1 — the checkout was abandoned (a cancelled Revolut order, an
  // expired Stripe session: neither can be paid any more), so a discounted
  // entry that is still unpaid gives its promo use back. releasePromoForEntry
  // releases once per entry and only for one still pending_payment that was
  // never paid, so a price-difference link (its entry is confirmed) and a
  // second observer both release nothing. NOT on 'failed': this state machine
  // lets a failed payment complete later, and that entry must still hold its
  // use. Best-effort; never fails the status change.
  if (updates.status === 'abandoned' && payment.race_registration_id && payment.kind !== GAP_PAYMENT_KIND) {
    try {
      const released = await releasePromoForEntry(db, payment.race_registration_id)
      if (!released.ok) logWarn('race-payments', 'promo use not given back after an abandoned checkout', { err: released.error, paymentId: payment.id, registrationId: payment.race_registration_id })
    } catch (e) {
      logWarn('race-payments', 'promo use not given back after an abandoned checkout', { err: e, paymentId: payment.id, registrationId: payment.race_registration_id })
    }
  }

  // Project into orders + emit lifecycle event (mig 085).
  // Best-effort — the payment update is already committed.
  try {
    const refreshed = { ...payment, ...updates }
    await syncOrderFromRacePayment({ db, payment: refreshed })
    const eventTypeByStatus = {
      completed: EVENT_TYPES.ORDER_COMPLETED,
      failed: EVENT_TYPES.ORDER_FAILED,
      abandoned: EVENT_TYPES.ORDER_ABANDONED,
    }
    const evType = eventTypeByStatus[updates.status]
    if (evType) {
      const locId = payment.race?.location_id || null
      await emitEvent({
        db,
        eventType: evType,
        contactEmail: payment.contact_email,
        contactId: payment.contact_id || null,
        locationId: locId,
        sourceType: 'race_registration',
        sourceId: payment.id,
        metadata: { amount_cents: refreshed.amount_cents, currency: payment.currency },
      })
      // EVENT-MOVE.5 — tag rules and order sequences are written for ENTRY
      // payments (an abandoned difference link is not a lapsed payer), so a
      // move_gap payment skips both on every transition.
      if (payment.contact_id && payment.kind !== GAP_PAYMENT_KIND) {
        await applyTagRules({ db, contactId: payment.contact_id })
        // Fire order_completed/failed/abandoned sequence trigger
        // (Tier 1A). Best-effort — error already swallowed by the
        // outer try/catch in this caller.
        await triggerSequencesForOrderStatus({
          contactId: payment.contact_id,
          locationId: locId,
          status: updates.status,
          sourceType: 'race_registration',
          orderId: payment.id,
        })
      }
    }
  } catch (e) {
    logWarn('race-payments', `orders/events sync (status) failed`, { err: e })
  }

  return { applied: updates, state_changed: true }
}

/**
 * Convenience wrapper for the embedded checkout + return page.
 * Pulls the live order state from Revolut so the front-end can show
 * an accurate status without waiting for the webhook to land.
 */
// The Glofox push can take a while (one call per team member), so on a public
// request it runs after the response (next/server after()). Outside a request
// scope (a script, a test) after() throws, and the push runs inline instead.
async function runAfterResponse(task) {
  try {
    after(task)
  } catch {
    return task()
  }
}

export async function refreshRacePaymentFromProvider(db, input) {
  if (!input?.id || !input?.payment_provider_ref) return input
  const providerName = input.payment_provider
  if (providerName !== 'revolut' && providerName !== 'stripe_connect') return input
  // Callers hand in whatever columns THEY needed (the public GET selects no
  // contact fields). markRacePaymentStatus and the order sync need the whole
  // row, or the order upsert writes null contact fields and the events lose
  // their studio, so read it here.
  const { data: payment, error: readErr } = await db
    .from('race_payments')
    .select(`*, race:race_event_id ( location_id )`)
    .eq('id', input.id)
    .maybeSingle()
  if (readErr || !payment) {
    logError('race-payments', 'refresh: payment unreadable; provider state not applied', { err: readErr, paymentId: input.id })
    return input
  }
  let normalized
  try {
    normalized = await paymentsFor(providerName).getPayment(payment.payment_provider_ref, {
      connectedAccountId: payment.connected_account_id || null,
    })
  } catch {
    return input
  }
  if (!normalized) return input
  const result = await markRacePaymentStatus({
    db,
    payment,
    revolutState: normalized.state,
    revolutAmount: Number.isFinite(normalized.amountCents) ? normalized.amountCents : null,
  })
  // If THIS refresh completed the payment, the webhook that lands later sees
  // no fresh transition and sends nothing, so the completion effects run here:
  // the entry confirmations (or, for a price difference, the gap receipt,
  // EVENT-MOVE.5) and, for an opted-in event, the Glofox push. Before
  // RACECONFIRM.1 only the gap receipt did, so an entry settled by the status
  // page (the buyer's return page beat the webhook) never got its confirmation
  // or its Glofox accounts. The confirmations' send-once stamps and the push's
  // already-linked check make a later attempt harmless.
  if (result?.applied?.status === 'completed') {
    try {
      const { glofoxPush } = await runRacePaymentCompletedEffects({ db, payment, applied: result.applied })
      if (glofoxPush) await runAfterResponse(glofoxPush)
    } catch (e) {
      logError('race-payments', 'completion effects failed after the refresh completed the payment', { err: e, paymentId: payment.id })
    }
  }
  const { data: refreshed } = await db
    .from('race_payments')
    .select('*')
    .eq('id', payment.id)
    .single()
  return refreshed || payment
}
