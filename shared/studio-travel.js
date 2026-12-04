// CROSSGAP.1 — a coach cannot be in two places at once, and cannot be in
// two STUDIOS a few minutes apart either.
//
// Richard, 4 Dec 2026: "run all 4" on the scheduler review. Two shifts of one
// person on one day CLASH when:
//
//   overlap  their hours overlap, at any studio of the organisation (this
//            studio included). Ends that only touch are not an overlap.
//   travel   they are at two DIFFERENT studios, both are CLASS shifts
//            (shared/shift-kind.js), and the gap between them is shorter than
//            STUDIO_TRAVEL_MINUTES. Back-to-back at the same studio is fine,
//            and an admin shift (towels, Instagram, a meeting) is left out:
//            it has no class waiting on the coach at a fixed minute.
//
// A clash is a QUESTION, never a wall: the write paths hold it until the
// manager confirms (`confirm_clashes`), the picker ranks it down, and the
// publish preview lists it. The number is one constant on purpose: when it
// changes, every surface changes with it.
//
// PURE and dependency-free apart from shift-kind: shared/ is the mobile seam.

import { shiftKindOf } from './shift-kind.js'

/** Minutes a coach needs between a class at one studio and a class at another. */
export const STUDIO_TRAVEL_MINUTES = 30

const TIME = /^(\d{1,2}):(\d{2})/

/** 'HH:MM(:SS)' → minutes since midnight, or null. Pure. */
export function minutesOfDay(t) {
  const m = String(t ?? '').match(TIME)
  if (!m) return null
  const h = Number(m[1])
  const mi = Number(m[2])
  if (h > 24 || mi > 59) return null
  return h * 60 + mi
}

/** 'class' | 'admin' for a window that carries `kind` (unknown = 'class'). */
const kindOf = (w) => shiftKindOf({ kind: w?.kind })

/**
 * Do two class shifts at two different studios need travel time between
 * them? The rule's first half, without the clock: same studio, a missing
 * studio, or an admin shift on either side answers false.
 */
export function needsTravelBetween(a, b) {
  if (!a?.location_id || !b?.location_id) return false
  if (a.location_id === b.location_id) return false
  return kindOf(a) === 'class' && kindOf(b) === 'class'
}

/**
 * How two same-day shifts of one person clash. Times are 'HH:MM(:SS)' on the
 * same date; a window that ends at or before it starts (none exist: gym shifts
 * do not cross midnight) never clashes, so a bad row cannot raise a false
 * question.
 *
 * @param {{ location_id?: string, start: string, end: string, kind?: string }} a
 * @param {{ location_id?: string, start: string, end: string, kind?: string }} b
 * @param {{ travelMinutes?: number }} [opts]
 * @returns {null | { type: 'overlap' } | { type: 'travel', gap_minutes: number }}
 */
export function shiftPairClash(a, b, { travelMinutes = STUDIO_TRAVEL_MINUTES } = {}) {
  const as = minutesOfDay(a?.start)
  const ae = minutesOfDay(a?.end)
  const bs = minutesOfDay(b?.start)
  const be = minutesOfDay(b?.end)
  if (as == null || ae == null || bs == null || be == null) return null
  if (ae <= as || be <= bs) return null
  if (as < be && bs < ae) return { type: 'overlap' }
  if (!needsTravelBetween(a, b)) return null
  const gap = ae <= bs ? bs - ae : as - be
  return gap < travelMinutes ? { type: 'travel', gap_minutes: gap } : null
}

/** '15 min' · '0 min'. Pure. */
export function travelGapLabel(minutes) {
  return `${Math.max(0, Math.round(Number(minutes) || 0))} min`
}

/**
 * The "… anyway?" question for clashes a write held, in the server's own
 * sentences (each once), for the web's confirm() and the phone's Alert.
 */
export function clashAnywayText(lines = [], verb = 'Assign') {
  const said = [...new Set((lines || []).filter(Boolean))]
  return `${said.join('\n')}\n\n${verb} anyway?`
}
