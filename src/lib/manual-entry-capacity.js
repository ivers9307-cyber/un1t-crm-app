// The capacity step of an entry added by hand, shared by its two doors: the
// host's "Add attendee" (host-manual-entry.js) and the staff "Add team"
// (/api/events/[id]/teams POST). Moved here from host-manual-entry.js so the
// two cannot drift.
//
// The count is the one every other gate uses: the entries of that start time
// that hold a place (holdingPlaces: confirmed, and unpaid ones still inside
// the event's hold), judged by the event's capacity mode with `held: true`.
//
// Capacity is never passed silently. A full time is refused unless the caller
// said yes (`confirmed`), and so is a count that could not be read. Each door
// words its own refusal; this decides only what happened.

import { wouldFit, spotsLeft } from '@/lib/event-signups'
import { holdingPlaces } from '@/lib/entry-policy'
import { LIVE_REGISTRATION_STATUSES } from '@/lib/audience-filter'
import { logError } from '@/lib/log'

const PAGE = 1000

/** Every live entry in one start time, paged; throws when a page cannot be read. */
async function readWaveEntries(db, raceId, waveId) {
  const rows = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('race_registrations')
      .select('id, status, registered_at, looking_for_team, team:teams ( size )')
      .eq('race_event_id', raceId)
      .eq('wave_id', waveId)
      .in('status', LIVE_REGISTRATION_STATUSES)
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`manual entry: wave entries read failed: ${error.message}`)
    rows.push(...(data || []))
    if (!data || data.length < PAGE) break
  }
  return rows
}

/**
 * Would a party of `partySize` fit the start time? The same count every other
 * gate uses (holdingPlaces + wouldFit, by the event's capacity mode).
 * `race` needs id, capacity_mode and entry_policy; `wave` its id and capacity.
 * @returns {Promise<{ known: true, fits: boolean, spotsLeft: number|null } | { known: false }>}
 */
export async function judgeManualCapacity(db, { race, wave, partySize, nowMs = Date.now() }) {
  if (!wave || wave.capacity === null || wave.capacity === undefined) return { known: true, fits: true, spotsLeft: null }
  const mode = race.capacity_mode === 'people' ? 'people' : 'teams'
  let rows
  try {
    rows = await readWaveEntries(db, race.id, wave.id)
  } catch (err) {
    logError('manual-entry', 'capacity could not be read', { err, eventId: race.id, waveId: wave.id })
    return { known: false }
  }
  const holding = holdingPlaces(rows, nowMs, race)
  return {
    known: true,
    fits: wouldFit(wave.capacity, holding, mode, partySize, { held: true }),
    spotsLeft: spotsLeft(wave.capacity, holding, mode, { held: true }),
  }
}

/**
 * The words for a time with places left, but not enough for this party. One
 * sentence for both doors (`where` is the door's own: "This event", "That time").
 */
export function placesLeftLine(where, left, partySize) {
  const who = partySize === 1 ? 'this person' : `these ${partySize}`
  return `${where} has ${left} ${left === 1 ? 'place' : 'places'} left. Adding ${who} puts it over its limit.`
}

/**
 * The gate both doors put in front of the write.
 *   it fits                         → ok, overCapacity false
 *   full, not confirmed             → 409 over_capacity, with the places left
 *   full, confirmed                 → ok, overCapacity true
 *   count unreadable, not confirmed → 503 capacity_unknown
 *   count unreadable, confirmed     → ok, overCapacity null (not known)
 * `confirmed` is true only for the caller's own `confirm_over_capacity: true`.
 *
 * @returns {Promise<
 *   | { ok: true, overCapacity: boolean|null }
 *   | { ok: false, status: 409, code: 'over_capacity', spotsLeft: number|null }
 *   | { ok: false, status: 503, code: 'capacity_unknown' }
 * >}
 */
export async function manualCapacityGate(db, { race, wave, partySize, confirmed = false, nowMs = Date.now() }) {
  const capacity = await judgeManualCapacity(db, { race, wave, partySize, nowMs })
  if (confirmed !== true) {
    if (!capacity.known) return { ok: false, status: 503, code: 'capacity_unknown' }
    if (!capacity.fits) return { ok: false, status: 409, code: 'over_capacity', spotsLeft: capacity.spotsLeft }
  }
  return { ok: true, overCapacity: capacity.known ? !capacity.fits : null }
}
