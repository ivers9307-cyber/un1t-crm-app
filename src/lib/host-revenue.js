// Host earnings (EVENTS-HOST.8, HOSTEARN.1).
//
// ONE computation for every money figure a host sees: the Overview tiles, the
// per-event tile, the Earnings page, the monthly statement and its CSV all go
// through loadHostLedger + summarizeHostLedger, so they cannot disagree.
//
// What a host's event payment is (mig 381 columns on race_payments):
//   amount_cents           what the BUYER paid: the ticket plus the booking fee
//   application_fee_cents  the booking fee, paid by the buyer on top and kept
//                          by the platform. It is never the host's money.
//   net_to_host_cents      the ticket portion (NULL for a Revolut/internal
//                          event, which has no booking fee: the ticket is
//                          amount_cents).
//   provider_fee_cents     what the payment processor took for this payment
//                          (mig 919). NULL = not recorded. Never estimated.
//
// The five figures, per payment and summed:
//   Gross ticket sales   the ticket portion. The booking fee is not in it. A
//                        date change's price difference (kind move_gap) is a
//                        charge on the host's own account with no booking
//                        fee, so it is ticket sales; it is not a booking.
//   Refunds              what refunds took off the host. A FULL refund also
//                        returns the booking fee to the host (order-refund.js,
//                        refund_application_fee), so it costs the host the
//                        ticket; a PARTIAL one comes off the host alone.
//   Disputes held        a chargeback in a money-withdrawn status
//                        (disputeDeductsFunds), capped at what is left of the
//                        charge after refunds so no money comes off twice.
//                        Stripe takes the disputed CHARGE from the host, the
//                        booking fee included, so a fully disputed sale nets
//                        below zero by the booking fee.
//   Processing fees      the sum of the fees that are recorded.
//   Net                  ticket sales - refunds - disputes - recorded fees.
//                        `net_basis` says whether every fee was known
//                        (after_fees), none was (before_fees) or some were
//                        (partial_fees): an unknown fee is unknown, never 0.
//
// Time: a sale counts when the payment COMPLETED (completed_at), a refund when
// it was refunded (refunded_at) and a dispute when it was opened, so a window
// (a month's statement, the last 30 days) follows the money, not the day the
// entry was made. The loader reads everything the host has; windows are cut
// from the same ledger in memory.

import { DEDUCTING_DISPUTE_STATUSES, disputeDeductsFunds } from './stripe-disputes'
import { GAP_PAYMENT_KIND } from './registration-entry'

const num = (x) => { const n = Number(x); return Number.isFinite(n) ? n : 0 }
const ms = (iso) => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? t : null }

export const NET_BASIS = Object.freeze({
  AFTER_FEES: 'after_fees',
  BEFORE_FEES: 'before_fees',
  PARTIAL_FEES: 'partial_fees',
})

const isSettled = (p) => p?.status === 'completed' || p?.status === 'refunded'

/**
 * One settled payment's figures. null for a payment that never moved money.
 * Pure.
 * @param {object} p  a race_payments row
 * @param {number} [disputedCents]  the deducting disputes on this payment, summed
 */
export function paymentEarnings(p, disputedCents = 0) {
  if (!isSettled(p)) return null
  const charged = Math.max(0, num(p.amount_cents))
  const bookingFee = Math.min(Math.max(0, num(p.application_fee_cents)), charged)
  const ticket = p.net_to_host_cents !== null && p.net_to_host_cents !== undefined
    ? Math.max(0, num(p.net_to_host_cents))
    : charged - bookingFee
  // A fully refunded payment is status 'refunded'; one with no amount on it
  // was refunded in full.
  const refundedRaw = Math.max(0, num(p.refunded_amount_cents))
  const refunded = Math.min(refundedRaw || (p.status === 'refunded' ? charged : 0), charged)
  const fullyRefunded = charged > 0 && refunded >= charged
  const hostRefund = Math.max(0, refunded - (fullyRefunded ? bookingFee : 0))
  const disputed = Math.min(Math.max(0, num(disputedCents)), Math.max(0, charged - refunded))
  // A free entry moved no money, so there is no fee to know.
  const feeExpected = charged > 0
  const rawFee = p.provider_fee_cents
  const feeKnown = rawFee !== null && rawFee !== undefined && Number.isFinite(Number(rawFee)) && Number(rawFee) >= 0
  return {
    charged_cents: charged,
    booking_fee_cents: bookingFee,
    ticket_cents: ticket,
    refunded_to_buyer_cents: refunded,
    refund_cents: hostRefund,
    dispute_cents: disputed,
    fee_expected: feeExpected,
    fee_cents: feeKnown ? Number(rawFee) : (feeExpected ? null : 0),
  }
}

/**
 * Turn payments and disputes into dated ledger lines: one `sale` per settled
 * payment, one `refund` when money went back, one `dispute` while Stripe holds
 * or has kept disputed money. Only a dispute that matches a payment in
 * `payments` by id counts, so rows that belong to other hosts are harmless.
 * Pure.
 */
export function buildHostLedger(payments, disputes = []) {
  const disputedByPayment = new Map()
  for (const d of (disputes || [])) {
    if (!d?.source_id || !disputeDeductsFunds(d.status)) continue
    const cur = disputedByPayment.get(d.source_id) || { cents: 0, at: null }
    cur.cents += num(d.amount_cents)
    if (d.created_at && (!cur.at || String(d.created_at) < cur.at)) cur.at = String(d.created_at)
    disputedByPayment.set(d.source_id, cur)
  }

  const lines = []
  let currency = null
  for (const p of (payments || [])) {
    const dispute = p?.id ? disputedByPayment.get(p.id) : null
    const e = paymentEarnings(p, dispute?.cents || 0)
    if (!e) continue
    if (!currency && p.currency) currency = p.currency
    const at = p.completed_at || p.created_at || null
    const base = { payment_id: p.id || null, event_id: p.race_event_id || 'unknown' }
    lines.push({
      ...base, type: 'sale', at,
      is_entry: p.kind !== GAP_PAYMENT_KIND,
      status: p.status,
      charged_cents: e.charged_cents,
      booking_fee_cents: e.booking_fee_cents,
      ticket_cents: e.ticket_cents,
      // The stored column as it is (0 for a Revolut/internal payment): only the
      // staff card's "Net to host" reads it.
      net_to_host_column_cents: num(p.net_to_host_cents),
      fee_expected: e.fee_expected,
      fee_cents: e.fee_cents,
    })
    if (e.refunded_to_buyer_cents > 0) {
      lines.push({
        ...base, type: 'refund', at: p.refunded_at || at,
        refund_cents: e.refund_cents,
        refunded_to_buyer_cents: e.refunded_to_buyer_cents,
      })
    }
    if (e.dispute_cents > 0) {
      lines.push({ ...base, type: 'dispute', at: dispute.at || at, dispute_cents: e.dispute_cents })
    }
  }
  return { lines, currency: currency || 'EUR' }
}

const emptyFigures = () => ({
  paidCount: 0,
  ticket_sales_cents: 0,
  booking_fee_cents: 0,
  refunds_cents: 0,
  disputes_cents: 0,
  processing_fee_cents: 0,
  fee_expected_count: 0,
  fee_known_count: 0,
  // The staff host card (/api/hosts/[id]/revenue) reads these on the BUYER's
  // side: gross is what buyers were charged (ticket + booking fee), refunded
  // is what buyers got back. No host page shows them.
  gross_cents: 0,
  fee_cents: 0,
  net_to_host_cents: 0,
  refunded_cents: 0,
  disputed_cents: 0,
})

function addLine(f, l) {
  if (l.type === 'sale') {
    if (l.is_entry) f.paidCount += 1
    f.ticket_sales_cents += l.ticket_cents
    f.booking_fee_cents += l.booking_fee_cents
    f.gross_cents += l.charged_cents
    f.fee_cents += l.booking_fee_cents
    f.net_to_host_cents += l.net_to_host_column_cents
    if (l.fee_expected) {
      f.fee_expected_count += 1
      if (l.fee_cents !== null) f.fee_known_count += 1
    }
    if (l.fee_cents !== null) f.processing_fee_cents += l.fee_cents
  } else if (l.type === 'refund') {
    f.refunds_cents += l.refund_cents
    f.refunded_cents += l.refunded_to_buyer_cents
  } else if (l.type === 'dispute') {
    f.disputes_cents += l.dispute_cents
    f.disputed_cents += l.dispute_cents
  }
}

function finish(f) {
  f.net_cents = f.ticket_sales_cents - f.refunds_cents - f.disputes_cents - f.processing_fee_cents
  f.net_basis = f.fee_known_count >= f.fee_expected_count
    ? NET_BASIS.AFTER_FEES
    : f.fee_known_count === 0 ? NET_BASIS.BEFORE_FEES : NET_BASIS.PARTIAL_FEES
  f.net_collected_cents = f.gross_cents - f.refunded_cents - f.disputed_cents
  return f
}

/**
 * Sum a ledger, optionally inside a window of instants [startMs, endMs). A
 * line whose time is unknown is counted only when there is no window. Returns
 * the lines it counted, oldest first, so a statement lists exactly the rows
 * its totals were made from. Pure.
 *
 * @param {{ lines: object[], currency?: string }} ledger
 * @param {Array<{id:string, name:string, race_date:string|null}>} [events]
 * @param {{ startMs?: number|null, endMs?: number|null }} [window]
 */
export function summarizeHostLedger(ledger, events = [], { startMs = null, endMs = null } = {}) {
  const eventById = new Map((events || []).map((e) => [e.id, e]))
  const windowed = startMs !== null || endMs !== null
  const totals = emptyFigures()
  const perEvent = new Map()
  const counted = []

  for (const l of (ledger?.lines || [])) {
    if (windowed) {
      const t = ms(l.at)
      if (t === null) continue
      if (startMs !== null && t < startMs) continue
      if (endMs !== null && t >= endMs) continue
    }
    counted.push(l)
    addLine(totals, l)
    if (!perEvent.has(l.event_id)) {
      const ev = eventById.get(l.event_id)
      perEvent.set(l.event_id, {
        event_id: l.event_id,
        name: ev?.name || 'Unknown event',
        race_date: ev?.race_date || null,
        ...emptyFigures(),
      })
    }
    addLine(perEvent.get(l.event_id), l)
  }

  finish(totals)
  const perEventArr = [...perEvent.values()].map(finish).sort(
    (a, b) => String(b.race_date || '').localeCompare(String(a.race_date || '')),
  )
  const byTime = [...counted].sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')))
  return { currency: ledger?.currency || 'EUR', totals, perEvent: perEventArr, lines: byTime }
}

/**
 * Pure aggregation over raw rows (no DB, no window): buildHostLedger +
 * summarizeHostLedger.
 */
export function aggregateHostRevenue(payments, events = [], disputes = []) {
  return summarizeHostLedger(buildHostLedger(payments, disputes), events)
}

const PAGE = 1000
const EVENT_CHUNK = 100
const PAYMENT_COLUMNS = 'id, race_event_id, kind, amount_cents, application_fee_cents, net_to_host_cents, provider_fee_cents, refunded_amount_cents, refunded_at, completed_at, created_at, status, currency'

/**
 * Read everything a host's money is made of: (1) the host's OWN events
 * (host_id is the fence: nothing below is read for any other event), (2) their
 * settled payments, events chunked and each chunk range-paginated past the
 * 1,000-row cap, (3) the money-withdrawn disputes on event entries. Step 3 is
 * not filtered by host in the query (a host can have thousands of payment
 * ids, too many for one `.in()`); buildHostLedger matches each dispute to this
 * host's own payments by id and ignores the rest. Any failed read THROWS: a
 * figure that could not be read is shown as unavailable, never as a smaller
 * number. Service-role client.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} db
 * @param {string} hostId
 * @returns {Promise<{ events: object[], lines: object[], currency: string }>}
 */
export async function loadHostLedger(db, hostId) {
  const { data: events, error: evErr } = await db
    .from('race_events')
    .select('id, name, race_date')
    .eq('host_id', hostId)
  if (evErr) throw new Error(`host revenue: events query failed: ${evErr.message}`)
  const eventIds = (events || []).map((e) => e.id)
  if (eventIds.length === 0) return { events: [], ...buildHostLedger([]) }

  const payments = []
  for (let i = 0; i < eventIds.length; i += EVENT_CHUNK) {
    const chunk = eventIds.slice(i, i + EVENT_CHUNK)
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await db
        .from('race_payments')
        .select(PAYMENT_COLUMNS)
        .in('race_event_id', chunk)
        .in('status', ['completed', 'refunded'])
        .order('id', { ascending: true })
        .range(from, from + PAGE - 1)
      if (error) throw new Error(`host revenue: payments query failed: ${error.message}`)
      payments.push(...(data || []))
      if (!data || data.length < PAGE) break
    }
  }
  if (payments.length === 0) return { events: events || [], ...buildHostLedger([]) }

  const disputes = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('stripe_disputes')
      .select('source_id, amount_cents, status, created_at')
      .eq('source_type', 'race_registration')
      .in('status', [...DEDUCTING_DISPUTE_STATUSES])
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`host revenue: disputes query failed: ${error.message}`)
    disputes.push(...(data || []))
    if (!data || data.length < PAGE) break
  }
  return { events: events || [], ...buildHostLedger(payments, disputes) }
}

/**
 * A host's figures, all time or from an instant on. `sinceIso` cuts the same
 * ledger by when the money moved (a sale by its completion, a refund by its
 * refund time), so "last 30 days" and a statement agree.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} db
 * @param {string} hostId
 * @param {{ sinceIso?: string|null }} [opts]
 */
export async function getHostRevenue(db, hostId, { sinceIso = null } = {}) {
  const ledger = await loadHostLedger(db, hostId)
  const startMs = sinceIso ? ms(sinceIso) : null
  if (sinceIso && startMs === null) throw new Error('host revenue: sinceIso is not a date')
  return summarizeHostLedger(ledger, ledger.events, { startMs })
}
