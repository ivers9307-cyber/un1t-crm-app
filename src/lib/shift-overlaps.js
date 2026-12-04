// SCHEDULE-DOUBLE-BOOKING.1 / BLOCKEDIT.1 review 4 / CROSSGAP.1 — "a coach
// cannot be in two places at once", as ONE check shared by every path that
// puts a coach on a shift or moves their hours:
//
//   POST /api/schedule/blocks/[id]/assignments   (assign one or several)
//   POST /api/schedule/blocks/bulk-assign        (one coach, many shifts)
//   PUT  /api/schedule/blocks/[id]               (a shift's hours)
//   PUT  /api/schedule/assignments/[id]          (one coach's own hours)
//   POST /api/schedule/shifts/copy-week|copy-month (skips, never holds)
//   the create_shift agent tool                  (refuses until allowed)
//
// The rule itself is shared/studio-travel.js (shiftPairClash): an overlap at
// any studio of the organisation, or two CLASS shifts at two studios less than
// STUDIO_TRAVEL_MINUTES apart. CROSSGAP.1 turned the old after-the-save toast
// into a question: the write paths hold a clash until the manager confirms
// (`confirm_clashes: true`), and a confirmed clash with ANOTHER studio's shift
// tells that studio's managers (src/lib/shift-clash-notices.js).
//
// ORGSCOPE.1 — the sentence prints the other shift's name, times and studio,
// so "another studio" means another studio of THIS organisation
// (siblingLocationIds). Unreadable siblings narrow the check to this studio;
// they never widen it.
//
// Never throws. A read that fails answers `checked: false` with no clashes,
// and the caller SAYS it could not check (a silent miss reads as "free").
// A clash check is a question for the manager, not a lock: failing open on an
// unreadable answer costs one unasked question, which the publish preview
// still asks.

import { siblingLocationIds } from './sibling-locations'
import { fmtTime } from './schedule-overlap'
import { shiftPairClash, travelGapLabel, STUDIO_TRAVEL_MINUTES } from '@shared/studio-travel'
import { logWarn } from './log'

/** The code a write path answers when it holds a clash for confirmation. */
export const SHIFT_CLASH_CODE = 'shift_clash'

/** The line a write path adds when the check could not be made. */
export const CLASH_UNCHECKED_LINE = 'Other shifts at this or the other studio could not be checked for clashes; check the roster before publishing.'

const PAGE = 1000

function clashText({ name, type, gap, other }) {
  const where = other.location_name ? ` at ${other.location_name}` : ''
  const shift = `${other.name} ${fmtTime(other.start)}–${fmtTime(other.end)}${where}`
  if (type === 'travel') {
    return `${name} is on ${shift} that day, ${travelGapLabel(gap)} from this shift: not enough time to get between studios (${STUDIO_TRAVEL_MINUTES} min).`
  }
  return other.pending
    ? `${name} is also being put on ${shift} — overlaps this shift.`
    : `${name} is already on ${shift} that day — overlaps this shift.`
}

/**
 * Every clash of every item, from one read.
 *
 * @param {object} db  service-role client
 * @param {Array<{
 *   key: string,             the caller's handle for this item (a profile id, a block id)
 *   profileId: string,
 *   locationId: string,      the studio of the shift being written
 *   locationName?: string,   (for the sentence a PEER item prints)
 *   blockId?: string,        that shift (excluded from the search)
 *   blockDate: string,       YYYY-MM-DD
 *   start_time: string,      the coach's OWN window on it
 *   end_time: string,
 *   kind?: string,           'class' | 'admin' (shift_templates.kind)
 *   shiftName?: string,      (for the sentence a PEER item prints)
 *   name?: string,           the coach's name, when no other shift names them
 * }>} items  Items of one person on one day are also judged against EACH
 *   OTHER: several shifts written in one request.
 * @param {{ logTag?: string }} [opts]
 * @returns {Promise<{ byKey: Map<string, object[]>, clashes: object[], checked: boolean }>}
 *   Each clash: { key, profileId, name, type: 'overlap'|'travel', gap_minutes,
 *   text, other: { assignment_id, block_id, location_id, location_name, name,
 *   start, end, kind, pending } }. `checked` false = the other shifts (or the
 *   other studios) could not be read; the answer is then this studio's at most.
 */
export async function findShiftClashes(db, items = [], { logTag = 'shift-clashes' } = {}) {
  const byKey = new Map()
  const usable = (items || []).filter((w) => w?.key && w.profileId && w.locationId && w.blockDate && w.start_time && w.end_time)
  if (usable.length === 0) return { byKey, clashes: [], checked: true }
  let checked = true
  try {
    // Each studio's scope: itself plus its organisation's other studios.
    const scopeOf = new Map()
    for (const locationId of new Set(usable.map((w) => w.locationId))) {
      const { ids, error } = await siblingLocationIds(db, locationId)
      if (error) {
        checked = false
        logWarn(logTag, 'sibling studios unreadable; the clash check is this studio only', { locationId, err: error.message })
      }
      scopeOf.set(locationId, [locationId, ...(error ? [] : ids || [])])
    }
    const allScope = [...new Set([...scopeOf.values()].flat())]
    const profileIds = [...new Set(usable.map((w) => w.profileId))]
    const dates = [...new Set(usable.map((w) => w.blockDate))]

    const rows = []
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await db
        .from('shift_assignments')
        .select('id, profile_id, block_id, status, start_time_override, end_time_override, shift_blocks!inner(id, location_id, block_date, start_time, end_time, shift_templates(name, kind), locations(name)), profiles:profile_id(full_name)')
        .in('profile_id', profileIds)
        .in('shift_blocks.location_id', allScope)
        .in('shift_blocks.block_date', dates)
        .order('id', { ascending: true })
        .range(from, from + PAGE - 1)
      if (error) {
        logWarn(logTag, 'other shifts unreadable; no clash check', { err: error.message })
        return { byKey: new Map(), clashes: [], checked: false }
      }
      rows.push(...(data || []))
      if (!data || data.length < PAGE) break
    }

    const nameOf = new Map()
    for (const r of rows) if (r?.profiles?.full_name) nameOf.set(r.profile_id, r.profiles.full_name)

    const all = []
    for (const item of usable) {
      const scope = scopeOf.get(item.locationId) || [item.locationId]
      const name = nameOf.get(item.profileId) || item.name || 'This coach'
      const mine = { location_id: item.locationId, start: item.start_time, end: item.end_time, kind: item.kind }
      const found = []
      const seen = new Set()
      const judge = (other) => {
        const hit = shiftPairClash(mine, other)
        if (hit) found.push({ key: item.key, profileId: item.profileId, name, type: hit.type, gap_minutes: hit.gap_minutes ?? null, other })
      }
      for (const r of rows) {
        const b = r?.shift_blocks
        if (r?.profile_id !== item.profileId || r.status === 'cancelled' || !b) continue
        // The filters above are the boundary; this re-check does not depend on
        // how PostgREST applies an embedded filter.
        if (b.block_date !== item.blockDate || !scope.includes(b.location_id)) continue
        if (item.blockId && (r.block_id === item.blockId || b.id === item.blockId)) continue
        if (seen.has(r.id)) continue
        seen.add(r.id)
        judge({
          assignment_id: r.id,
          block_id: b.id ?? r.block_id ?? null,
          location_id: b.location_id,
          location_name: b.locations?.name ?? null,
          name: b.shift_templates?.name || 'another shift',
          start: r.start_time_override || b.start_time,
          end: r.end_time_override || b.end_time,
          kind: b.shift_templates?.kind ?? null,
          pending: false,
        })
      }
      // Shifts written in the SAME request (bulk assign: Hatch at 9 and
      // Stillorgan at 9:15 in one go) are each other's other shift.
      for (const peer of usable) {
        if (peer === item || peer.profileId !== item.profileId || peer.blockDate !== item.blockDate) continue
        if (!scope.includes(peer.locationId) || (item.blockId && peer.blockId === item.blockId)) continue
        judge({
          assignment_id: null,
          block_id: peer.blockId ?? null,
          location_id: peer.locationId,
          location_name: peer.locationName ?? null,
          name: peer.shiftName || 'another shift',
          start: peer.start_time,
          end: peer.end_time,
          kind: peer.kind ?? null,
          pending: true,
        })
      }
      found.sort((a, b) => String(a.other.start).localeCompare(String(b.other.start)))
      for (const c of found) c.text = clashText({ name: c.name, type: c.type, gap: c.gap_minutes, other: c.other })
      if (found.length > 0) byKey.set(item.key, [...(byKey.get(item.key) || []), ...found])
      all.push(...found)
    }
    return { byKey, clashes: all, checked }
  } catch (e) {
    logWarn(logTag, 'clash check threw; no clash check', { err: e?.message })
    return { byKey: new Map(), clashes: [], checked: false }
  }
}

/**
 * The clashes an edit CREATES: those on the new window that the old window
 * did not already have with the same shift (or had, but milder: a travel gap
 * that became an overlap is new). A manager trimming a shift that already
 * clashed is not asked again.
 */
export function newClashes(after = [], before = []) {
  const id = (c) => `${c.profileId}|${c.other?.assignment_id ?? c.other?.block_id}|${c.type}`
  const had = new Set((before || []).map(id))
  return (after || []).filter((c) => !had.has(id(c)))
}

/** The sentence for an "anyway?" question: every clash once, in order. */
export function clashQuestion(clashes = []) {
  return [...new Set((clashes || []).map((c) => c.text).filter(Boolean))].join(' ')
}

/** A clash as a response carries it: names and times, no other ids. */
export function clashForClient(c) {
  return {
    profile_id: c.profileId,
    name: c.name,
    type: c.type,
    gap_minutes: c.gap_minutes,
    text: c.text,
  }
}
