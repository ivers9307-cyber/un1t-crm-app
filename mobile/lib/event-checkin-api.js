// Event check-in roster + actions (EVENT-CHECKIN.C). Goes through api() so
// the Bearer token + x-impersonate-target header are attached correctly —
// never hand-roll headers here (see the impersonation-header lesson).

//
// HOSTAPP.1 — `mine` is an event of the host this person is linked to: the host
// portal's own door routes, which take only that host's events.

import { api } from './api'
import { getEventSetup } from './event-form-api'
import { isRaceKind } from 'shared/events'

const door = (eventId, mine) => `/api/${mine ? 'host/' : ''}events/${eventId}/checkin`

export async function getCheckinRoster(eventId, { locationId, mine = false } = {}) {
  if (!mine) return api(door(eventId), { locationId })
  // The host's list names no event: its page read does.
  const [roster, setup] = await Promise.all([api(door(eventId, true)), getEventSetup(eventId, { mine })])
  if (roster?.success !== true) return roster
  if (setup?.success !== true) return setup
  return { ...roster, data: { ...roster.data, event: { ...setup.data, isRace: isRaceKind(setup.data.kind) } } }
}

export function checkInMember(eventId, { teamMemberId, registrationId, locationId, mine = false } = {}) {
  return api(door(eventId, mine), {
    method: 'POST',
    body: { team_member_id: teamMemberId, race_registration_id: registrationId },
    locationId,
  })
}

export function undoCheckInMember(eventId, { teamMemberId, registrationId, locationId, mine = false } = {}) {
  const qs = `team_member_id=${encodeURIComponent(teamMemberId)}&race_registration_id=${encodeURIComponent(registrationId)}`
  return api(`${door(eventId, mine)}?${qs}`, { method: 'DELETE', locationId })
}

export function checkInWholeTeam(eventId, { registrationId, locationId, mine = false } = {}) {
  return api(`${door(eventId, mine)}/all`, {
    method: 'POST',
    body: { race_registration_id: registrationId },
    locationId,
  })
}

// Check in by scanning a per-attendee QR. The eventId + token come from the
// scanned URL (parseCheckinQr); the server re-verifies the signed token.
export function scanCheckin(eventId, { token, locationId, mine = false } = {}) {
  if (mine) return api(door(eventId, true), { method: 'POST', body: { code: token } })
  return api(`/api/events/${eventId}/checkin/scan`, {
    method: 'POST',
    body: { token },
    locationId,
  })
}
