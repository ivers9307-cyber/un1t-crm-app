// src/lib/class-coach-match.js
//
// CLASSCOACH.1 — which rostered coach covers which class. PURE: no IO.
//
// A class takes the coach whose shift covers ALL of it. Rules:
//   - Never a guess: a class no shift touches is 'none', and one a shift only
//     partly covers is 'partial' (the coach is named, with their hours, so a
//     person can decide).
//   - Class shifts only (SHIFTTYPE.1): an admin shift never puts its holder on
//     a class. Cancelled assignments are not on the shift.
//   - A published roster wins. A coach found only on an unpublished roster is
//     'draft': what the class would get once the roster is published.
//   - The coach's own hours decide (workingWindow: assignment override, then
//     block, then template), read on the studio's clock.

import { workingWindow } from '@shared/working-time'
import { isAdminShift } from '@shared/shift-kind'
import { dateKeyIn, timeLabelIn } from '@shared/zoned-time'

// One entry per person, in name order.
function coachList(hits) {
  const byId = new Map()
  for (const h of hits) {
    if (!byId.has(h.profile_id)) {
      byId.set(h.profile_id, { profile_id: h.profile_id, name: h.coach_name, shift_start: h.start, shift_end: h.end })
    }
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name) || a.profile_id.localeCompare(b.profile_id))
}

/**
 * @param {Array<{ id: string, name: string|null, starts_at: string, ends_at: string|null }>} classes
 * @param {Array<object>} shifts  workingWindow rows plus { coach_name, published, kind }
 * @param {string} zone  the studio's IANA zone
 * @returns {Array<{ id, name, starts_at, date, start, end, status: 'filled'|'draft'|'partial'|'none',
 *   coaches: Array<{ profile_id, name, shift_start, shift_end }> }>}
 */
export function matchCoachesToClasses(classes, shifts, zone) {
  const windows = (shifts || []).filter((s) => !isAdminShift(s)).flatMap((s) => {
    const w = workingWindow(s, zone)
    return w ? [{ ...w, coach_name: s.coach_name, published: s.published }] : []
  })

  return (classes || []).map((c) => {
    const startMs = Date.parse(c.starts_at)
    // A class with no end is judged on its start alone.
    const endMs = c.ends_at ? Date.parse(c.ends_at) : startMs + 1
    const touching = windows.filter((w) => w.startMs < endMs && w.endMs > startMs)
    const covering = touching.filter((w) => w.startMs <= startMs && w.endMs >= endMs)
    const published = covering.filter((w) => w.published)

    let status = 'none'
    let hits = []
    if (published.length) { status = 'filled'; hits = published }
    else if (covering.length) { status = 'draft'; hits = covering }
    else if (touching.length) { status = 'partial'; hits = touching }

    return {
      id: c.id,
      name: c.name,
      starts_at: c.starts_at,
      date: dateKeyIn(startMs, zone),
      start: timeLabelIn(c.starts_at, zone),
      end: c.ends_at ? timeLabelIn(c.ends_at, zone) : null,
      status,
      coaches: coachList(hits),
    }
  })
}

/** How many classes are in each state. */
export function summariseClassCoaches(rows) {
  const out = { total: 0, filled: 0, draft: 0, partial: 0, none: 0 }
  for (const r of rows || []) { out.total += 1; out[r.status] += 1 }
  return out
}
