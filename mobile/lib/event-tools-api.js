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
