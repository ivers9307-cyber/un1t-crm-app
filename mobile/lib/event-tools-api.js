// W19 — the staff event tools on the phone: live sales, an event's entries,
// moving an entry to another time, cancelling an entry, and placing a solo
// entrant in a team. Every call goes through api(), so the Bearer token, the
// active studio and x-impersonate-target are built once (never hand-roll
// headers here: see the impersonation-header lesson).
//
// These are the staff WEB's own routes, unchanged. Every rule (who may do it,
// room in a time, what cannot be moved or cancelled, what is emailed) is
// enforced there; the screens only ask and show the answer
// (mobile/lib/event-entries.js words it).

import { api } from './api'

const enc = encodeURIComponent

/** GET /api/events/[id]/sales → { success, data: { people, bookings, capped, places, series } }. Counts only. */
export function getEventSales(eventId, { locationId } = {}) {
  return api(`/api/events/${enc(eventId)}/sales`, { locationId })
}

/** GET /api/events/[id]/teams → { success, data: entries[], moved_out } (every entry of the event, any status). */
export function getEventEntries(eventId, { locationId } = {}) {
  return api(`/api/events/${enc(eventId)}/teams`, { locationId })
}

/** GET /api/event-registrations/[id]/move-targets → { success, data: { entry, source, targets } }. */
export function getMoveTargets(registrationId, { locationId } = {}) {
  return api(`/api/event-registrations/${enc(registrationId)}/move-targets`, { locationId })
}

/**
 * POST /api/event-registrations/[id]/move. Never moves money. `notify` is
 * ALWAYS sent as the person chose it: the route's own default is true (it
 * emails the new tickets), and a missing key must not decide that.
 * `force` only after the server answered wave_full and the person said so.
 */
export function moveEntry(registrationId, { targetEventId, targetWaveId, notify, force = false, locationId } = {}) {
  return api(`/api/event-registrations/${enc(registrationId)}/move`, {
    method: 'POST',
    body: { target_event_id: targetEventId, target_wave_id: targetWaveId || null, notify: notify === true, force: force === true },
    locationId,
  })
}

/** POST /api/registrations/[id]/cancel. Frees the place, keeps the entry and its payment record. Never refunds; sends nothing. */
export function cancelEntry(registrationId, { locationId } = {}) {
  return api(`/api/registrations/${enc(registrationId)}/cancel`, { method: 'POST', locationId })
}

/** POST /api/registrations/[id]/place — put a solo entrant into an existing team entry on the same event. The route emails them. */
export function placeSolo(registrationId, { teamRegistrationId, locationId } = {}) {
  return api(`/api/registrations/${enc(registrationId)}/place`, {
    method: 'POST',
    body: { team_registration_id: teamRegistrationId },
    locationId,
  })
}

// ── W19b: the door tools ────────────────────────────────────────────────────

/** GET /api/events/[id]/walk-up → { success, data: { event, times, party_sizes } }. What the door form asks; no money, no names. */
export function getWalkUpForm(eventId, { locationId } = {}) {
  return api(`/api/events/${enc(eventId)}/walk-up`, { locationId })
}

/**
 * POST /api/events/[id]/walk-up — make an UNPAID entry and answer its pay
 * link. Charges nothing and sends nothing. `confirmOverCapacity` only after
 * the server answered over_capacity and the person said so.
 * The route answers the same entry and link for a repeat inside two minutes,
 * so sending this again after a lost answer cannot make a second entry.
 */
export function createWalkUp(eventId, { name, email, phone, partySize, waveId, confirmOverCapacity = false, locationId } = {}) {
  return api(`/api/events/${enc(eventId)}/walk-up`, {
    method: 'POST',
    body: {
      name,
      email,
      phone: phone || null,
      party_size: partySize,
      wave_id: waveId || null,
      ...(confirmOverCapacity === true ? { confirm_over_capacity: true } : {}),
    },
    locationId,
  })
}

/** GET /api/events/[id]/waitlist → { success, data: { rows, waiting } }. The screens show a name only (event-door-tools.js). */
export function getEventWaitlist(eventId, { locationId } = {}) {
  return api(`/api/events/${enc(eventId)}/waitlist`, { locationId })
}

/**
 * POST /api/events/[id]/waitlist/offer with `{ row_id }` — offer a place to
 * ONE person. A row id is always sent: without one the route offers to the
 * whole list, which the app never does.
 */
export function offerWaitlistPlace(eventId, { rowId, locationId } = {}) {
  if (!rowId) return Promise.resolve({ success: false, status: 400, error: 'Choose someone on the waitlist first.' })
  return api(`/api/events/${enc(eventId)}/waitlist/offer`, { method: 'POST', body: { row_id: rowId }, locationId })
}

/**
 * GET /api/events/[id]/raffle?summary=1 → { success, data: { raffle } }: the
 * raffle's id, name, open flag and prices only. A server from before the
 * parameter ignores it and answers the page's whole state, so a caller still
 * reduces the answer (raffleOpen, raffleForm) before keeping any of it.
 */
export function getEventRaffle(eventId, { locationId } = {}) {
  return api(`/api/events/${enc(eventId)}/raffle?summary=1`, { locationId })
}

/**
 * POST /api/events/[id]/raffle/sales — record a sale made at the door. It
 * charges nobody. `requestId` is the route's idempotency key: the same id sent
 * twice records one sale and answers the same numbers.
 */
export function recordRaffleSale(eventId, { requestId, buyerName, buyerEmail, quantity, paymentMethod, locationId } = {}) {
  return api(`/api/events/${enc(eventId)}/raffle/sales`, {
    method: 'POST',
    body: { request_id: requestId, buyer_name: buyerName, buyer_email: buyerEmail, quantity, payment_method: paymentMethod },
    locationId,
  })
}
