// REFUNDCANCEL.1 — what a refund may do to the event entry it paid for.
//
// Richard, 1 Dec 2026: a full refund cancels the upcoming booking; on a
// partial refund the person refunding chooses; a refund is always a person's
// decision, so nothing here is reached from a cancel or a move
// (tests/refund-one-way-guard.test.js).
//
// An order's BOOKING STATE says what a refund of it could cancel:
//
//   'upcoming'      an event entry whose event day has not passed (the day
//                   itself still counts): a refund may cancel it
//   'past'          the event has been: nothing to cancel
//   'team_blocked'  a placed solo's own row, or a team entry solos were
//                   placed into: cancelRaceRegistration refuses both, so the
//                   refund goes ahead and the booking is left for staff
//   'gap'           a move's price difference (race_payments.kind move_gap):
//                   refunding it never cancels and never offers the choice
//   null            the order is not for an event entry, or it is a duplicate
//                   charge on an entry another paid payment covers
//
// Reads are grouped (one per table, chunked), never one per order, and THROW
// on a failed read: an unknown state must never be guessed. No writes.
import { GAP_PAYMENT_KIND } from '@/lib/registration-entry'
import { eventToday } from '@/lib/event-day'
import { logError } from '@/lib/log'

// 100 entries a read: the placed-into read below then stays far under the
// 1,000-row cap (a team holds a handful of placed solos at most).
const CHUNK = 100
const NONE = Object.freeze({ state: null, registrationId: null })

function chunks(ids) {
  const list = [...new Set(ids.filter(Boolean))]
  const out = []
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK))
  return out
}

/**
 * Pure. See the table above; the rules apply in that order of precedence:
 * gap, team_blocked, past, upcoming.
 * @returns {'upcoming'|'past'|'team_blocked'|'gap'|null}
 */
export function judgeBookingState({ sourceType, paymentKind, registrationStatus, placedIntoCount, eventDate, today, paymentId = null, activePaymentId = null, activePaymentPaid = false }) {
  if (sourceType !== 'race_registration') return null
  if (paymentKind === GAP_PAYMENT_KIND) return 'gap'
  // A duplicate charge: the entry's live payment (race_registrations.
  // active_payment_id) is ANOTHER payment, and that one was paid. Refunding
  // the duplicate must never cancel the paid entry. The pointer is set when
  // a checkout is created, not when it is paid, so when it sits on a payment
  // that was never paid (a later checkout, abandoned), THIS paid payment is
  // the entry and is judged as usual. No pointer (older rows): as usual.
  if (activePaymentId && paymentId && activePaymentId !== paymentId && activePaymentPaid === true) return null
  if (registrationStatus === 'placed' || (Number(placedIntoCount) || 0) > 0) return 'team_blocked'
  // A no-show is over whatever the date: there is nothing left to cancel.
  if (registrationStatus === 'no_show') return 'past'
  if (eventDate && String(eventDate).slice(0, 10) < today) return 'past'
  return 'upcoming'
}

/**
 * Pure. What the cascade does with the saved choice and the state now.
 * 'cancel' means "call the cancel"; anything else is the outcome to record.
 * @returns {'cancel'|'not_applicable'|'kept'|'not_upcoming'|'team_blocked'}
 */
export function bookingOutcomeFor({ cancelBooking, state }) {
  if (state === null || state === undefined || state === 'gap') return 'not_applicable'
  if (cancelBooking !== true) return 'kept'
  if (state === 'past') return 'not_upcoming'
  if (state === 'team_blocked') return 'team_blocked'
  return 'cancel'
}

/**
 * @param {object} db  service-role client
 * @param {Array<{ id: string, source_type: string, source_id: string }>} orders
 * @returns {Promise<Map<string, { state: 'upcoming'|'past'|'team_blocked'|'gap'|null, registrationId: string|null }>>}
 */
export async function readBookingContexts(db, orders, nowMs = Date.now()) {
  const out = new Map()
  const entries = []
  for (const o of orders || []) {
    if (o?.source_type === 'race_registration' && o.source_id) entries.push(o)
    else if (o?.id) out.set(o.id, NONE)
  }
  if (!entries.length) return out

  const payments = new Map()
  for (const ids of chunks(entries.map((o) => o.source_id))) {
    const { data, error } = await db.from('race_payments').select('id, race_registration_id, kind').in('id', ids)
    if (error) throw new Error(`refund-booking: race_payments read failed: ${error.message}`)
    for (const p of data || []) payments.set(p.id, p)
  }

  const regIds = [...payments.values()].map((p) => p.race_registration_id)
  const regs = new Map()
  const placedInto = new Map()
  for (const ids of chunks(regIds)) {
    const { data, error } = await db.from('race_registrations')
      .select('id, status, active_payment_id, race:race_events!race_event_id ( id, race_date, locations:location_id ( id, timezone ) )')
      .in('id', ids)
    if (error) throw new Error(`refund-booking: race_registrations read failed: ${error.message}`)
    for (const r of data || []) regs.set(r.id, r)
    // eslint-disable-next-line guardrails/no-uncapped-supabase-limit -- at most 100 team entries a read, each with a handful of placed solos: never near 1,000 rows
    const { data: placed, error: placedErr } = await db.from('race_registrations')
      .select('id, placed_into_registration_id')
      .in('placed_into_registration_id', ids)
      .limit(1000)
    if (placedErr) throw new Error(`refund-booking: placed-into read failed: ${placedErr.message}`)
    for (const r of placed || []) placedInto.set(r.placed_into_registration_id, (placedInto.get(r.placed_into_registration_id) || 0) + 1)
  }

  // Was each entry's OTHER live payment paid? One more read, only for the
  // entries whose pointer names a payment that is not the one being judged.
  const otherLive = new Set()
  for (const p of payments.values()) {
    const live = regs.get(p.race_registration_id)?.active_payment_id
    if (live && live !== p.id) otherLive.add(live)
  }
  const livePaid = new Set()
  for (const ids of chunks([...otherLive])) {
    const { data, error } = await db.from('race_payments').select('id, status').in('id', ids)
    if (error) throw new Error(`refund-booking: live payment read failed: ${error.message}`)
    for (const p of data || []) if (String(p.status || '').toLowerCase() === 'completed') livePaid.add(p.id)
  }

  for (const o of entries) {
    const payment = payments.get(o.source_id)
    const reg = payment ? regs.get(payment.race_registration_id) : null
    if (!payment || !reg) { out.set(o.id, NONE); continue }
    const state = judgeBookingState({
      sourceType: o.source_type,
      paymentKind: payment.kind,
      paymentId: payment.id,
      activePaymentId: reg.active_payment_id ?? null,
      activePaymentPaid: livePaid.has(reg.active_payment_id),
      registrationStatus: reg.status,
      placedIntoCount: placedInto.get(reg.id) || 0,
      eventDate: reg.race?.race_date || null,
      today: eventToday(reg.race, nowMs),
    })
    out.set(o.id, { state, registrationId: reg.id })
  }
  return out
}

/** readBookingContexts, states only: what the list routes hand to the screen. */
export async function readBookingStates(db, orders, nowMs = Date.now()) {
  const ctx = await readBookingContexts(db, orders, nowMs)
  return new Map([...ctx].map(([id, c]) => [id, c.state]))
}

/**
 * A list of orders with `booking_state` on each row, for a list route. A
 * failed read never fails the list: every row gets null (the screen then
 * shows no booking line; the refund core still judges the booking itself)
 * and the failure is logged.
 */
export async function withBookingStates(db, rows, nowMs = Date.now()) {
  let states = new Map()
  try {
    states = await readBookingStates(db, rows, nowMs)
  } catch (err) {
    logError('refund-booking', 'booking states unreadable for an orders list', { err })
  }
  return (rows || []).map((r) => ({ ...r, booking_state: states.get(r.id) ?? null }))
}
