// What the phone's event check-in screens say and show (the roster at
// races/checkin/[id] and the scanner at races/scan). Pure: no React, no IO.
//
// The words are the web door's (src/lib/door-result.js, which the phone cannot
// import): one answer per outcome, each with a tone. The tone picks a colour
// AND an icon and the title says it in text, so colour is never the only
// signal. A request that got no answer is never a success, and never a
// certain failure either: it says what may be so and what to do.
//
// Every function here reads what api() (mobile/lib/api.js) hands a screen: the
// server's own envelope, with `status` (the HTTP one, unless the route sent its
// own) on a refusal, or `transport: true` when no answer arrived at all.

import { studioTimeLabel } from './studio-zone'

// ── payment labels (the web door's) ─────────────────────────────────────────
export const PAY_LABEL = {
  paid: 'Paid',
  free: 'Free',
  added: 'Added by host',
  refunded: 'Refunded',
  none: 'No payment recorded',
  pending: 'Not paid',
  cancelled: 'Cancelled',
}
export const PAY_TONE = { paid: 'ok', free: 'plain', added: 'plain', refunded: 'bad', none: 'plain', pending: 'bad', cancelled: 'bad' }

/** A member's `pay` → `{ label, tone }`, or null when the list carries none (an older answer) or one this build does not know. */
export function payChip(pay) {
  if (typeof pay !== 'string' || !Object.prototype.hasOwnProperty.call(PAY_LABEL, pay)) return null
  return { label: PAY_LABEL[pay], tone: PAY_TONE[pay] }
}

// ── outcomes ────────────────────────────────────────────────────────────────
const R = (kind, tone, title, detail = null) => ({ kind, tone, title, detail })

// No readable answer came back, so what happened on the server is not known.
const NO_ANSWER = 'No answer'
const RETRY = 'Check the connection and try again.'
const SERVER_BUSY = 'The server could not take it just now. Try again.'
const SIGNED_OUT = 'You are signed out. Sign in again.'

const isEnvelope = (res) => !!res && typeof res === 'object'
// The server answered in our own shape and said it failed.
const isServer = (res) => typeof res.status === 'number' && res.status >= 500

// Nothing we can read came back (a dropped request, an edge error page): the
// write may or may not have landed, so the words must not say either for sure.
const noAnswer = (res) => !isEnvelope(res) || res.transport === true

// Why a request the server answered did not land, in words.
function why(res, fallback) {
  if (isServer(res)) return SERVER_BUSY
  if (res.status === 401) return SIGNED_OUT
  return (typeof res.error === 'string' && res.error) || fallback
}

/**
 * The answer to one check-in, by tap (POST /checkin) or by scan (POST /checkin/scan).
 * @param {object} res  what api() returned
 * @param {{ name?: string|null, at?: string|null }} [known]  the name the screen
 *   already holds, and when an earlier check-in was made, already written in the
 *   event studio's zone (checkedInAtLabel)
 * @returns {{ kind: string, tone: 'ok'|'warn'|'bad', title: string, detail: string|null }}
 */
export function doorOutcome(res, { name = null, at = null } = {}) {
  if (noAnswer(res)) return R('failed', 'bad', NO_ANSWER, `${name || 'They'} may not be checked in. ${RETRY}`)
  const data = isEnvelope(res.data) ? res.data : {}
  const who = data.name || name || null
  if (res.success === true) {
    if (data.already_checked_in === true) {
      return R('already', 'warn', 'Already checked in', [who, at ? `at ${at}` : null].filter(Boolean).join(' · ') || null)
    }
    return R('checked_in', 'ok', who ? `${who} checked in` : 'Checked in')
  }
  if (res.code === 'not_checkable') {
    // Here `status` is the entry's own (the route sends it; api() keeps it).
    if (res.status === 'pending_payment') return R('not_paid', 'bad', 'Not paid', who ? `${who}: this entry has not been paid for.` : 'This entry has not been paid for.')
    if (res.status === 'cancelled') return R('cancelled', 'bad', 'Cancelled', who ? `${who}: this entry was cancelled.` : 'This entry was cancelled.')
    return R('refused', 'bad', 'Not checked in', res.error || 'This entry cannot be checked in.')
  }
  if (isServer(res)) return R('failed', 'bad', 'Could not check in', SERVER_BUSY)
  if (res.status === 404) return R('not_found', 'bad', 'Not found', 'Nobody on this event matches that.')
  if (res.status === 401) return R('failed', 'bad', 'Could not check in', SIGNED_OUT)
  if (typeof res.status === 'number' && res.status >= 400 && res.status < 500) {
    return R('refused', 'bad', 'Not checked in', res.error || 'That could not be checked in.')
  }
  return R('failed', 'bad', 'Could not check in', 'Something went wrong. Try again.')
}

/** The answer to taking one check-in back (DELETE /checkin). */
export function undoOutcome(res, { name = null } = {}) {
  if (isEnvelope(res) && res.success === true) return R('undone', 'warn', name ? `${name} marked not in` : 'Marked not in')
  if (noAnswer(res)) return R('failed', 'bad', NO_ANSWER, `${name || 'They'} may still be checked in. Pull to refresh.`)
  const still = name ? `${name} is still checked in.` : 'They are still checked in.'
  return R('failed', 'bad', 'Could not undo', `${still} ${why(res, 'That could not be undone.')}`)
}

/** The answer to "Check in all" on one entry (POST /checkin/all). */
export function teamOutcome(res, { label = null } = {}) {
  if (isEnvelope(res) && res.success === true) return R('checked_in', 'ok', label ? `${label} checked in` : 'Checked in')
  if (noAnswer(res)) return R('failed', 'bad', NO_ANSWER, `They may not be checked in. ${RETRY}`)
  return R('failed', 'bad', 'Could not check them in', why(res, 'That could not be checked in.'))
}

/**
 * When an earlier check-in was made, on the event studio's clock ('14:05', with
 * the zone's abbreviation when the phone is on another clock), or null.
 * `zone` is the studio's own (mobile/lib/use-studio-zone.js): never a literal.
 */
export function checkedInAtLabel(iso, zone, viewerZone) {
  // A formatter that throws (a zone this build cannot read) is no time, never an exception.
  try {
    return studioTimeLabel(iso, zone, viewerZone) || null
  } catch {
    return null
  }
}

// ── a refresh racing a tap ──────────────────────────────────────────────────
// A roster read that set off before a tap finished may hold the row as it was
// before that tap. The screen takes a mark when a read starts and counts each
// tap as it finishes: an answer whose mark is behind is stale and is not put
// on screen (the screen asks again).
export function createTapClock() {
  let done = 0
  return {
    /** Taken when a roster read starts. */
    mark() { return done },
    /** A tap's request has finished and its rows are set. */
    tapDone() { done += 1 },
    /** Did a tap finish after this read started? */
    isStale(mark) { return mark !== done },
  }
}

/** Does this answer keep the ticket held (not read again while it stays in view)? Only one that checked the person in, now or before. */
export function holdsTicket(kind) {
  return kind === 'checked_in' || kind === 'already'
}

// ── the scanner's gate ──────────────────────────────────────────────────────
// The camera reports a ticket many times a second for as long as it is in
// view, and React state set in the handler is not read back until the next
// render. So the scanner asks this (held in a ref) before it does anything:
// one request at a time, and one request per ticket however long it is held
// up. A ticket counts again once it has been out of view for the hold.
export const SAME_CODE_HOLD_MS = 3000

export function createScanGate({ holdMs = SAME_CODE_HOLD_MS } = {}) {
  let busy = false // a request is in flight, or its answer is still on screen
  let last = null
  let lastSeen = 0
  return {
    /** Should this sighting be acted on? Call it for EVERY sighting, so a ticket still in view keeps its hold. */
    take(code, now) {
      const same = last !== null && code === last
      const held = same && now - lastSeen < holdMs
      if (same) lastSeen = now
      if (busy || held) return false
      busy = true
      last = code
      lastSeen = now
      return true
    },
    /** The answer has been dismissed. `forget`: the ticket did not check anyone in, so it may be read again at once. */
    release({ forget = false } = {}) {
      busy = false
      if (forget) { last = null; lastSeen = 0 }
    },
    get busy() { return busy },
  }
}

// ── the list ────────────────────────────────────────────────────────────────
export const DOOR_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'out', label: 'Not in' },
  { key: 'in', label: 'In' },
]

const lower = (s) => String(s ?? '').trim().toLowerCase()
const membersOf = (reg) => (Array.isArray(reg?.team?.team_members) ? reg.team.team_members : [])
const groupTitle = (reg) =>
  [reg.wave_time, reg.wave_label && reg.wave_label !== reg.wave_time ? reg.wave_label : null].filter(Boolean).join(' · ') || 'No time'

/**
 * The door list as the screen draws it: grouped by session (wave) when the
 * event has more than one, filtered by the tab and the search. The list keeps
 * the order the server sent (session order, then name).
 *
 * Counts, overall and per group, cover every person whatever the tab or the
 * search, so a header reads "3 of 10 in" while only the 7 to arrive are listed.
 * An entry with nobody named on it is one person to arrive, as the server's
 * own headcount has it.
 *
 * @param {Array} registrations  GET /api/events/[id]/checkin → data.registrations
 * @param {{ filter?: 'all'|'out'|'in', query?: string }} [opts]
 * @returns {{ grouped: boolean, present: number, expected: number, shown: number,
 *   groups: Array<{ key: string, title: string|null, present: number, expected: number,
 *     entries: Array<{ reg: object, members: object[] }> }> }}
 */
export function buildDoorView(registrations, { filter = 'all', query = '' } = {}) {
  const regs = Array.isArray(registrations) ? registrations.filter(Boolean) : []
  const q = lower(query)
  const grouped = new Set(regs.map((r) => r.wave_id || '')).size > 1
  const groups = new Map()
  let present = 0
  let expected = 0
  let shown = 0
  const wanted = (m) => (filter === 'out' ? !m.checked_in : filter === 'in' ? !!m.checked_in : true)

  for (const reg of regs) {
    const key = grouped ? (reg.wave_id || '') : 'all'
    if (!groups.has(key)) groups.set(key, { key, title: grouped ? groupTitle(reg) : null, present: 0, expected: 0, entries: [] })
    const g = groups.get(key)
    const members = membersOf(reg)
    if (members.length === 0) {
      g.expected += 1
      expected += 1
      if (!q && filter !== 'in') { g.entries.push({ reg, members: [] }); shown += 1 }
      continue
    }
    for (const m of members) {
      g.expected += 1
      expected += 1
      if (m?.checked_in) { g.present += 1; present += 1 }
    }
    const teamMatch = !!q && lower(reg.team?.name).includes(q)
    const visible = members
      .filter((m) => !q || teamMatch || lower(m.name).includes(q) || lower(m.email).includes(q))
      .filter(wanted)
    if (visible.length) { g.entries.push({ reg, members: visible }); shown += visible.length }
  }
  return { grouped, present, expected, shown, groups: [...groups.values()] }
}

/**
 * The entries that cannot come in (never paid for, or cancelled) that a search
 * matches, each with why. They are not on the door list and not counted: this
 * is so the door can tell "not paid" from "not on the list". Nothing is shown
 * until something is searched for.
 * @param {Array} others  GET /api/events/[id]/checkin → data.others
 * @returns {Array<{ key: string, reg: object, member: object, label: string }>}
 */
export function findOthers(others, query) {
  const q = lower(query)
  if (!q || !Array.isArray(others)) return []
  const out = []
  for (const reg of others) {
    if (!reg) continue
    const label = reg.status === 'pending_payment' ? PAY_LABEL.pending : reg.refunded ? 'Cancelled · refunded' : PAY_LABEL.cancelled
    const teamMatch = lower(reg.team?.name).includes(q)
    for (const m of membersOf(reg)) {
      if (teamMatch || lower(m.name).includes(q) || lower(m.email).includes(q)) out.push({ key: `${reg.id}:${m.id}`, reg, member: m, label })
    }
  }
  return out
}
