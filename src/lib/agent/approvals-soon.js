// approvals-soon.js — APPROVALSOON.1. Tell the team while there is still time.
//
// A booking request the agent files for the team (a class booking in draft
// mode, a booking with no credit) waits in Approvals. Two alerts existed: one
// when the request is made, and one when it has waited 24 hours. A request
// made on Tuesday afternoon for Wednesday's 07:00 class got the first, never
// reached the second, and expired at 07:00 with nobody having looked. 21 of
// 156 booking requests in 90 days ended that way.
//
// The owner's call (8 Dec 2026): say nothing to the customer, and alert the
// team three hours before the class.
//
// One more alert per request, to the people the first alert goes to (owners
// and managers at the studio):
//
//   - three hours before the class starts;
//   - never in the studio's night (21:00 to 07:00 on its own clock). Three
//     hours before a 07:00 class is 04:00, and an alert nobody reads until
//     they are at the door is not "while there is still time": it goes at
//     20:00 the evening before instead;
//   - never within an hour of the request being made (the first alert has
//     only just gone). A request made less than three hours before its class
//     gets this one an hour after the first, in the morning if that hour is
//     in the night;
//   - not at all when that leaves less than thirty minutes before the class.
//
// Sent once per person per request by the push ledger (notifyUsersAtRolesOnce,
// key `agent_request_soon:<id>`): a send that reached nobody releases its
// claim and the next 15-minute tick tries again, so nothing is stamped on the
// request row. It names the class and its time, never the customer.

import { notifyUsersAtRolesOnce } from '@/lib/push-dedup'
import { getLocationZones, instantToZonedParts, addDaysIn, zonedWallClockToInstant, DEFAULT_TZ } from '@/lib/location-time'
import { pushOutcome } from '@/lib/push-outcome'
import { logError, logWarn } from '@/lib/log'
import { formatClassTime } from './dublin-format'

export const SOON_HOURS = 3
// The first alert has only just gone: wait this long before a second.
export const SOON_MIN_AGE_MS = 60 * 60_000
// Less than this before the class, a second alert changes nothing.
export const SOON_MIN_LEFT_MS = 30 * 60_000
// The studio's day, for this alert: [07:00, 21:00) on its own clock.
export const SOON_DAY_FROM = '07:00'
export const SOON_DAY_TO_HOUR = 21
// Where an alert that would fall in the night goes instead: the evening
// before, with an hour of the day left to act in.
export const SOON_EVENING = '20:00'
const SOON_DAY_FROM_HOUR = Number(SOON_DAY_FROM.slice(0, 2))
const HOUR_MS = 3_600_000

/** Is this instant inside the studio's day? Pure. */
export function inStudioDay(ms, zone = DEFAULT_TZ) {
  if (!Number.isFinite(ms)) return false
  const { h } = instantToZonedParts(ms, zone)
  return h >= SOON_DAY_FROM_HOUR && h < SOON_DAY_TO_HOUR
}

/**
 * When the "still waiting" alert for a request is due, or null when there is
 * no useful moment for one. Pure.
 * @param {{ startsAtMs: number, createdAtMs?: number|null, zone?: string }} input
 * @returns {number|null} UTC ms
 */
export function soonAlertDueMs({ startsAtMs, createdAtMs = null, zone = DEFAULT_TZ } = {}) {
  if (!Number.isFinite(startsAtMs)) return null

  // Three hours before; out of the night, back to the evening before it.
  let due = startsAtMs - SOON_HOURS * HOUR_MS
  if (!inStudioDay(due, zone)) {
    const at = instantToZonedParts(due, zone)
    const evening = at.h >= SOON_DAY_TO_HOUR ? at.dateKey : addDaysIn(at.dateKey, -1, zone)
    due = zonedWallClockToInstant(evening, SOON_EVENING, zone) ?? due
  }

  // Not on the heels of the first alert; out of the night, on to the morning.
  if (Number.isFinite(createdAtMs) && createdAtMs + SOON_MIN_AGE_MS > due) {
    due = createdAtMs + SOON_MIN_AGE_MS
    if (!inStudioDay(due, zone)) {
      const at = instantToZonedParts(due, zone)
      const morning = at.h >= SOON_DAY_TO_HOUR ? addDaysIn(at.dateKey, 1, zone) : at.dateKey
      due = zonedWallClockToInstant(morning, SOON_DAY_FROM, zone) ?? due
    }
  }

  if (!inStudioDay(due, zone)) return null
  return due <= startsAtMs - SOON_MIN_LEFT_MS ? due : null
}

/**
 * Is this request due its "still waiting" alert now? Only a pending class
 * booking whose class has a readable start that is still ahead, and never in
 * the studio's night (a tick that was late does not ring at midnight). Pure.
 */
export function isSoonAlertDue({ kind, status, startsAtMs, createdAtMs = null, nowMs, zone = DEFAULT_TZ } = {}) {
  if (kind !== 'class_booking' || status !== 'pending') return false
  if (!Number.isFinite(startsAtMs) || !Number.isFinite(nowMs) || startsAtMs <= nowMs) return false
  const due = soonAlertDueMs({ startsAtMs, createdAtMs, zone })
  return due != null && nowMs >= due && inStudioDay(nowMs, zone)
}

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)

/**
 * The alert. The class's name is the request's own; its day and time are
 * rendered from the stored start on the studio's clock, never from a label
 * somebody wrote. No customer name: this text shows on a lock screen. Pure.
 */
export function soonAlertPayload(row, { zone = DEFAULT_TZ } = {}) {
  const name = clean(row?.details?.class_name) || 'A class'
  const when = formatClassTime(Math.floor(Date.parse(row?.details?.starts_at || '') / 1000), zone)
  return {
    title: 'Booking request still waiting',
    body: `${name}, ${when}: a booking request for this class has not been decided yet.`,
    category: 'agent_requests',
    emailSubject: 'A booking request is still waiting',
    // The type the phone already opens Approvals for.
    data: { type: 'agent_request', request_id: row.id },
  }
}

/**
 * Alert the team about every pending class booking that is due. `rows` are
 * the sweep's pending rows (id, location_id, kind, status, created_at,
 * details). Never throws.
 * @returns {Promise<{ alerted: number, failed: number, zones_unread: number }>}
 */
export async function sendSoonAlerts(db, rows, { nowMs = Date.now() } = {}) {
  const out = { alerted: 0, failed: 0, zones_unread: 0 }
  const candidates = (rows || []).filter((r) => r?.id && r.kind === 'class_booking' && r.status === 'pending' && r.location_id
    && Date.parse(r.details?.starts_at || '') > nowMs)
  if (!candidates.length) return out

  // Each studio's own clock decides its night. A failed read sends nothing
  // this tick: a guessed zone could ring a studio at four in the morning.
  let zones
  try {
    zones = await getLocationZones(db, candidates.map((r) => r.location_id), { nowMs })
  } catch (err) {
    out.zones_unread = 1
    logError('approvals-soon', 'studio zones unreadable; no alert this tick, retried next tick', { err: err?.message || String(err) })
    return out
  }

  for (const row of candidates) {
    try {
      const zone = zones.get(row.location_id) ?? DEFAULT_TZ
      const createdAtMs = Date.parse(row.created_at || '')
      const due = isSoonAlertDue({
        kind: row.kind,
        status: row.status,
        startsAtMs: Date.parse(row.details.starts_at),
        createdAtMs: Number.isFinite(createdAtMs) ? createdAtMs : null,
        nowMs,
        zone,
      })
      if (!due) continue
      const result = await notifyUsersAtRolesOnce(db, `agent_request_soon:${row.id}`, row.location_id, ['owner', 'manager'], soonAlertPayload(row, { zone }))
      const outcome = pushOutcome(result)
      if (outcome === 'failed') {
        out.failed++
        logWarn('approvals-soon', 'alert reached nobody; retried next tick', { id: row.id, location_id: row.location_id })
      } else if (outcome === 'delivered') {
        out.alerted++
      }
      // 'settled': everyone already has it (an earlier tick), or nobody at
      // the studio takes this alert. Nothing to count, nothing to retry.
    } catch (err) {
      out.failed++
      logError('approvals-soon', 'row threw; retried next tick', { id: row?.id, err: err?.message || String(err) })
    }
  }
  return out
}
