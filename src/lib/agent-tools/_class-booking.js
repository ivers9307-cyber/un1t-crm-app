// MCPWRITES.3 — what the three class booking tools share. Not a tool
// (tests/agent-tools-guard.test.js NOT_TOOLS). The platform work is in
// src/lib/staff-class-bookings.js; this file resolves the class and the
// contact from the tool's ctx and turns an outcome into the tool's answer.

import { ToolRefusal } from './registry.js'
import { contactReadableAt } from './_contact-scope.js'
import { hasPermissionForLocation } from '@/lib/permissions'
import { formatInZone } from '@/lib/location-time'
import { loadBookableClass } from '@/lib/staff-class-bookings'

/** Contacts at the booking studio: the tool takes a contact, so the contact must be the caller's to find. */
export const classBookingGate = (user, studioId) => hasPermissionForLocation(user, studioId, 'contacts')

export const ONE_AT_A_TIME = 'Make one booking change at a time and wait for its answer; never retry on your own, '
  + 'and if the answer says the outcome is not known, check get_class_roster or ask the user before doing anything else.'

/** The class at this studio; another studio's id, a cancelled class and a random uuid are one not_found. */
export async function classAtStudio(db, studio, occurrenceId, { mustBeAhead = false, nowMs } = {}) {
  const klass = await loadBookableClass(db, studio.id, occurrenceId)
  if (!klass) throw new ToolRefusal('not_found', 'Class not found at this studio.')
  if (mustBeAhead && !(Date.parse(klass.starts_at) > nowMs)) {
    throw new ToolRefusal('conflict', 'That class has already started.')
  }
  return klass
}

/** The contact must be readable through the tool's ctx; missing and unreadable are one not_found. */
export async function contactInReach(db, user, contactId, ctx) {
  if (!(await contactReadableAt(db, user, contactId, ctx))) throw new ToolRefusal('not_found', 'Contact not found.')
}

export function describeClass(klass, zone) {
  return {
    id: klass.id,
    name: klass.name,
    starts: formatInZone(klass.starts_at, zone, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
    zone,
  }
}

/** done → returns; anything else is a refusal the client can explain. Never tool_failed for "unknown". */
export function settle(outcome) {
  if (outcome.outcome === 'done') return outcome
  if (outcome.outcome === 'not_found') throw new ToolRefusal('not_found', outcome.message)
  throw new ToolRefusal('conflict', outcome.message)
}
