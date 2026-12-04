// STRIPEDISPUTE.1 — Stripe dispute (chargeback) handling.
//
// Stripe payments here are DIRECT charges on a connected account (an event
// host's, or a studio's own): that account is the merchant of record, the
// dispute is debited from its balance and answered in its own Stripe dashboard,
// and Stripe emails it. What the CRM was missing is its own side: staff never
// heard, and the host earnings rollup kept counting money Stripe had already
// taken back.
//
// The webhook (/api/webhooks/stripe) hands charge.dispute.* events to
// recordStripeDispute, which (1) re-reads the dispute from Stripe, because
// events arrive out of order and the row must hold the status Stripe holds
// NOW, (2) finds the Checkout Session the disputed payment came from, (3)
// finds which of our sales owns that session, (4) upserts the stripe_disputes
// row, (5) notes it on the orders ledger, and (6) tells staff once when it
// opens and once when it is lost.
//
// A failure to look up or record THROWS: the route answers non-2xx so Stripe
// sends the event again, and every write here can be repeated.

import { sendOpsAlert } from './ops-alerts'
import { alertMastersOfDispute } from './dispute-master-alert'
import { logWarn, logError } from './log'

const SCOPE = 'stripe-disputes'
const STRIPE_RAIL = 'stripe_connect'

/** The events the webhook hands to recordStripeDispute. */
export const STRIPE_DISPUTE_EVENTS = Object.freeze([
  'charge.dispute.created',
  'charge.dispute.updated',
  'charge.dispute.closed',
  'charge.dispute.funds_withdrawn',
  'charge.dispute.funds_reinstated',
])

/**
 * The statuses in which Stripe holds (or has kept) the disputed money: a formal
 * chargeback that is open, under appeal, or lost. An inquiry (`warning_*`)
 * withdraws nothing, `won` puts the money back, and `prevented` never became a
 * chargeback. A status this list does not name never deducts.
 */
export const DEDUCTING_DISPUTE_STATUSES = Object.freeze([
  'needs_response',
  'under_review',
  'appeal_needs_response',
  'appeal_under_review',
  'lost',
])

/** Is the disputed money off the merchant's balance in this status? */
export function disputeDeductsFunds(status) {
  return DEDUCTING_DISPUTE_STATUSES.includes(status)
}

const CLOSED_STATUSES = ['won', 'lost', 'warning_closed', 'prevented']
const isInquiry = (status) => String(status || '').startsWith('warning_')

// Where a Checkout Session id can live. `select` always includes id + the
// location (race payments carry theirs on the parent event). Stripe rail only:
// the same columns hold Revolut order ids for Revolut sales.
const SOURCES = [
  { type: 'race_registration', table: 'race_payments', select: 'id, race:race_event_id ( location_id )', label: 'event entry' },
  { type: 'donation', table: 'donations', select: 'id, location_id', label: 'donation' },
  { type: 'class_booking', table: 'class_booking_requests', select: 'id, location_id', label: 'paid class booking' },
]

/**
 * Which of our rows owns this Checkout Session. Returns
 * { source_type, source_id, location_id, label } or null when none does.
 * Throws on a read error (a failed read is not "not ours").
 */
export async function resolveStripeDisputeSource(db, sessionId) {
  if (!sessionId) return null
  for (const s of SOURCES) {
    const { data, error } = await db
      .from(s.table)
      .select(s.select)
      .eq('payment_provider_ref', sessionId)
      .eq('payment_provider', STRIPE_RAIL)
      .limit(1)
    if (error) throw error
    const row = Array.isArray(data) ? data[0] : data
    if (row) {
      return {
        source_type: s.type,
        source_id: row.id,
        location_id: row.location_id ?? row.race?.location_id ?? null,
        label: s.label,
      }
    }
  }
  return null
}

const idOf = (x) => (typeof x === 'string' ? x : x?.id || null)

// The dispute object as Stripe returned it, minus everything that describes the
// payer: `evidence` (name, email, IP, addresses, free text) and
// `payment_method_details` (the card).
function scrub(dispute) {
  const raw = JSON.parse(JSON.stringify(dispute ?? {}))
  delete raw.evidence
  delete raw.payment_method_details
  return raw
}

/** Map a Stripe Dispute object (+ what we resolved) to a stripe_disputes row. */
export function stripeDisputeRow(dispute, { sessionId = null, account = null, source = null } = {}) {
  const dueBy = Number(dispute?.evidence_details?.due_by)
  return {
    dispute_id: dispute.id,
    charge_id: idOf(dispute.charge),
    payment_intent_id: idOf(dispute.payment_intent),
    checkout_session_id: sessionId,
    connected_account_id: account,
    location_id: source?.location_id ?? null,
    source_type: source?.source_type ?? null,
    source_id: source?.source_id ?? null,
    status: dispute.status ?? null,
    reason: dispute.reason ?? null,
    amount_cents: Number.isFinite(dispute.amount) ? dispute.amount : null,
    currency: dispute.currency ? String(dispute.currency).toUpperCase() : null,
    due_at: Number.isFinite(dueBy) && dueBy > 0 ? new Date(dueBy * 1000).toISOString() : null,
    raw: scrub(dispute),
    updated_at: new Date().toISOString(),
  }
}

/**
 * Record the dispute on the orders ledger row for this Checkout Session, if one
 * exists. orders.status has no 'disputed' value and this does not add one: the
 * dispute rides in metadata. Throws on error.
 */
export async function noteStripeDisputeOnOrder(db, sessionId, row) {
  if (!sessionId) return false
  const { data, error } = await db.from('orders').select('id, metadata').eq('payment_provider_ref', sessionId).limit(1)
  if (error) throw error
  const order = Array.isArray(data) ? data[0] : data
  if (!order) return false
  const metadata = {
    ...(order.metadata || {}),
    stripe_dispute: {
      dispute_id: row.dispute_id,
      status: row.status,
      reason: row.reason,
      amount_cents: row.amount_cents,
      currency: row.currency,
      due_at: row.due_at,
      updated_at: row.updated_at,
    },
  }
  const { error: upErr } = await db.from('orders').update({ metadata }).eq('id', order.id)
  if (upErr) throw upErr
  return true
}

function money(cents, currency) {
  if (!Number.isFinite(cents)) return 'an unknown amount'
  return `${(cents / 100).toFixed(2)} ${currency || 'EUR'}`
}

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/**
 * Tell staff about a dispute: the studio organisation's ops-alert recipients
 * (push fallback), or, when the dispute cannot be tied to a studio's
 * organisation, the platform masters. `kind` is 'opened' or 'lost'.
 * Best-effort: never throws. Returns { sent: boolean, reason?, channel? }.
 */
export async function alertStaffOfStripeDispute(db, kind, row, source) {
  try {
    let loc = null
    let reason = null
    if (!row.location_id) {
      reason = 'no_location'
    } else {
      const { data, error } = await db
        .from('locations')
        .select('organization_id, name')
        .eq('id', row.location_id)
        .maybeSingle()
      if (error || !data?.organization_id) {
        logWarn(SCOPE, 'location unreadable for dispute alert', { disputeId: row.dispute_id, err: error })
        reason = 'no_org'
      } else {
        loc = data
      }
    }
    const lost = kind === 'lost'
    const inquiry = !lost && isInquiry(row.status)
    const amount = money(row.amount_cents, row.currency)
    const what = source?.label || (reason === 'no_location' ? 'unmatched payment' : 'sale')
    const due = row.due_at ? new Date(row.due_at).toUTCString() : 'not given'
    const subject = lost
      ? `CHARGEBACK LOST: ${amount} (${what})`
      : inquiry
        ? `CARD PAYMENT INQUIRY: ${amount} (${what})`
        : `CHARGEBACK OPENED: ${amount} (${what})`
    const lead = lost
      ? 'A card dispute was <strong>lost</strong>; the money stays with the customer.'
      : inquiry
        ? 'A customer\'s bank has asked about a card payment. No money has been taken back yet, but an unanswered inquiry can become a chargeback.'
        : 'A customer has disputed a card payment. Stripe has already taken the disputed amount off the balance of the account that took the payment, and holds it until the dispute is decided.'
    const who = `<p>This payment was taken on a connected Stripe account (the event host's, or the studio's own), which is the merchant. ${lost
      ? 'Nothing more can be done in the CRM.'
      : '<strong>That account answers the dispute in its own Stripe dashboard before the deadline</strong>, or it is lost automatically. It cannot be answered from the CRM.'} The platform booking fee is not returned automatically. The entry or booking has not been changed: removing it is your decision.</p>`
    const unmatchedNote = reason === 'no_location'
      ? '<p>The disputed payment came through a CRM checkout but matches no sale in the CRM, so no studio was told. Find it in Stripe by its Checkout Session id.</p>'
      : ''
    const htmlBody = `
      <p>${lead}</p>
      ${who}
      ${unmatchedNote}
      <ul>
        <li>Amount: ${esc(amount)}</li>
        <li>Reason: ${esc(row.reason || 'not given')}</li>
        <li>Respond by: ${esc(due)}</li>
        <li>Sale: ${esc(what)}${source?.source_id ? ` (${esc(source.source_id)})` : ''}</li>
        <li>Studio: ${esc(loc?.name || row.location_id || 'unknown')}</li>
        <li>Stripe account: ${esc(row.connected_account_id || 'unknown')}</li>
        <li>Checkout Session: ${esc(row.checkout_session_id || 'unknown')}</li>
        <li>Dispute id: ${esc(row.dispute_id)}</li>
      </ul>`
    const pushBody = lost ? subject : `${subject}. Respond by ${due}`
    if (!loc) {
      logError(SCOPE, 'dispute with no studio organisation to alert; alerting the platform masters', { disputeId: row.dispute_id, sessionId: row.checkout_session_id, kind, reason })
      const sent = await alertMastersOfDispute(db, { subject, htmlBody, pushBody, disputeId: row.dispute_id, scope: SCOPE, pushType: 'stripe_dispute' })
      return { sent, reason, channel: 'masters' }
    }
    await sendOpsAlert({
      organizationId: loc.organization_id,
      locationId: row.location_id,
      subject,
      htmlBody,
      pushBody,
    }, { db })
    return { sent: true }
  } catch (e) {
    logWarn(SCOPE, 'dispute alert failed', { disputeId: row.dispute_id, err: e })
    return { sent: false, reason: 'error' }
  }
}

/**
 * Handle one charge.dispute.* event. Returns
 * { recorded: false, reason: 'not_ours' } for a charge the CRM never took, or
 * { recorded: true, status, alerted: 'opened' | 'lost' | null }.
 * Throws when the session lookup, a ledger read or the dispute write fails, so
 * the caller can ask Stripe to deliver the event again.
 *
 * @param {object} db      service-role client
 * @param {object} event   the verified Stripe event
 * @param {object} stripe  the Stripe client (getStripe())
 */
export async function recordStripeDispute(db, event, stripe) {
  const payload = event?.data?.object || {}
  const account = event?.account || null
  const requestOpts = account ? { stripeAccount: account } : undefined

  // The status Stripe holds now. Events can arrive out of order (an `updated`
  // after the `closed`), so the payload alone could move a row backwards. If
  // the re-read fails, the payload is still better than losing the dispute.
  let dispute = payload
  try {
    // (id, params, options): the account goes in the options, never the params (STRIPEACCT.1).
    const fresh = await stripe.disputes.retrieve(payload.id, undefined, requestOpts)
    if (fresh?.id) dispute = fresh
  } catch (e) {
    logWarn(SCOPE, 'dispute re-read failed; recording the event payload', { disputeId: payload.id, type: event?.type, err: e })
  }

  // Direct charges live on the connected account, so the session lookup is
  // scoped to it, exactly as charge.refunded does.
  const paymentIntentId = idOf(dispute.payment_intent)
  let session = null
  if (paymentIntentId) {
    const sessions = await stripe.checkout.sessions.list({ payment_intent: paymentIntentId, limit: 1 }, requestOpts)
    session = sessions?.data?.[0] || null
  }
  // No Checkout Session: a charge the account took outside the CRM. Hosts and
  // studios run their own Stripe accounts, so this is normal traffic.
  if (!session) return { recorded: false, reason: 'not_ours' }

  const source = await resolveStripeDisputeSource(db, session.id)

  // What we held before this event, so each alert goes out once. An unreadable
  // row is "unknown": only the created event may then alert.
  let previous = null
  let previousKnown = true
  const { data: existing, error: readErr } = await db
    .from('stripe_disputes')
    .select('status')
    .eq('dispute_id', dispute.id)
    .maybeSingle()
  if (readErr) {
    previousKnown = false
    logWarn(SCOPE, 'earlier dispute row unreadable', { disputeId: dispute.id, err: readErr })
  } else {
    previous = existing || null
  }

  const row = stripeDisputeRow(dispute, { sessionId: session.id, account, source })
  const { error: upErr } = await db.from('stripe_disputes').upsert(row, { onConflict: 'dispute_id' })
  if (upErr) throw upErr

  if (!source) {
    logWarn(SCOPE, 'no sale row for the disputed checkout session', { disputeId: row.dispute_id, sessionId: session.id })
  }

  // Ledger note: best-effort, the dispute row above is the record.
  try {
    await noteStripeDisputeOnOrder(db, session.id, row)
  } catch (e) {
    logWarn(SCOPE, 'orders note failed', { disputeId: row.dispute_id, err: e })
  }

  let alerted = null
  const firstSight = previousKnown ? !previous : event?.type === 'charge.dispute.created'
  if (row.status === 'lost') {
    if (previousKnown ? previous?.status !== 'lost' : event?.type === 'charge.dispute.closed') alerted = 'lost'
  } else if (firstSight && !CLOSED_STATUSES.includes(row.status)) {
    alerted = 'opened'
  }
  if (alerted) await alertStaffOfStripeDispute(db, alerted, row, source)

  return { recorded: true, status: row.status, alerted }
}
