// HOME-LOC.4 — pure logic for the Home surface: the 7-day shift window,
// agenda grouping, and the on-site tile list. No native imports.
//
// Tile gates mirror the Studio hub EXACTLY (mobile/app/(staff)/(tabs)/studio.jsx):
// AC + doors on `studio_management`, timer on `class_timer`, TV on
// `tv_displays`, music + plugs on the ONE `device_control` key —
// deliberately the same resolution, not parallel checks that could drift.
// Icon/subtitle strings are copied verbatim from that hub too, so the
// Home tile and the Studio hub tile for the same feature read identically.
// TILES order does NOT follow the hub, though — it follows plan §3
// (music first). TODO(HOME-LOC): when studio.jsx is next touched, have the
// hub import and render this array instead of keeping its own ChoiceCard
// list, so the two can't drift apart again.

import { isoDate, addDays, parseIsoDate, shortDate, timeRange } from './dates'
import { canMobile } from './permissions'
import { effShiftStart, effShiftEnd } from './schedule-team'

export function shiftWindow(now = new Date()) {
  return { startDate: isoDate(now), endDate: isoDate(addDays(now, 6)) }
}

// HOME-LOC.4b — built from schedule-team.js's effShiftStart/effShiftEnd (the
// SAME override → legacy-row → template resolution schedule.jsx's own cards
// use — not a parallel copy that could drift), rendered through dates.js's
// timeRange() so Home matches PersonalDashboard/schedule.jsx's spaced
// en-dash convention ('06:00 – 14:00'). timeRange(start, end) renders
// ' – ' for two empty strings and 'start – ' for a start with no end, so
// both cases are guarded explicitly rather than exposing that raw output.
export function shiftTimeLabel(shift) {
  const start = effShiftStart(shift)
  const end = effShiftEnd(shift)
  if (!start && !end) return ''
  if (!end) return start.slice(0, 5)
  if (!start) return end.slice(0, 5)
  return timeRange(start, end)
}

/** Agenda groups for the next `days` days from todayIso; empty days dropped. */
export function groupShiftsByDay(shifts, todayIso, days = 7) {
  const start = parseIsoDate(todayIso)
  // Explicit intent, not a lean on epoch arithmetic: a malformed/missing
  // todayIso has no window to build, full stop.
  if (!start) return []
  const out = []
  for (let i = 0; i < days; i++) {
    const iso = isoDate(addDays(start, i))
    const dayShifts = (shifts || []).filter((s) => s?.shift_date === iso)
    if (dayShifts.length === 0) continue
    // Sort key matches schedule.jsx's own Team-view sort (effShiftStart,
    // untimed-first via the '' fallback) rather than the rendered label.
    dayShifts.sort((a, b) => (effShiftStart(a) || '').localeCompare(effShiftStart(b) || ''))
    out.push({
      iso,
      label: i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : shortDate(addDays(start, i)),
      shifts: dayShifts,
    })
  }
  return out
}

// APPLOOK.2: the line under Home's title. Only a confirmed answer says where the
// person is: a remembered studio is still being checked.
/** @param {{ physStatus?: string, studioName?: string | null }} args */
export function homeTopDetail({ physStatus, studioName }) {
  if (physStatus === 'at_studio' && studioName) return `You’re at ${studioName}`
  if (physStatus === 'loading' && studioName) return 'Checking where you are'
  return 'Your next 7 days'
}

// Order + copy: icon/title/subtitle deliberately match
// mobile/app/(staff)/(tabs)/studio.jsx's ChoiceCard list verbatim for the
// four tiles that already exist there — Home is a second entry point onto
// the same features, not a re-imagining of them. The ORDER here follows
// plan §3 (music first), not the hub's AC-first order.
// `locAware: true` marks a tile whose destination screen actually READS the
// ?loc= route param (control-location.js's override tier) rather than
// binding straight to activeLocation. The manual controls launcher
// (HOME-LOC.9b) filters to these — forwarding ?loc= to a screen that
// ignores it is a false affordance: the header names one studio, the
// screen commands another. Timer/TV are not yet loc-aware (follow-up).
const TILES = [
  { key: 'sonos',  href: '/sonos',  perm: 'device_control',    icon: 'musical-notes-outline', title: 'Studio music',     subtitle: 'Play, pause, volume, favourites', locAware: true },
  { key: 'shelly', href: '/shelly', perm: 'device_control',    icon: 'flash-outline',         title: 'Lighting control', subtitle: 'Switch an adopted Shelly relay on or off', locAware: true },
  { key: 'ac',     href: '/ac',     perm: 'studio_management', icon: 'snow-outline',          title: 'Air conditioning', subtitle: 'Sensibo gym floor + LG ThinQ units', locAware: true },
  { key: 'doors',  href: '/doors',  perm: 'studio_management', icon: 'key-outline',           title: 'Door unlock',      subtitle: 'UniFi Access doors', locAware: true },
  { key: 'timer',  href: '/timer',  perm: 'class_timer',       icon: 'stopwatch-outline',     title: 'Class timer',      subtitle: 'Run a Myzone-style interval timer on the TV' },
  { key: 'tv',     href: '/tv',     perm: 'tv_displays',       icon: 'tv-outline',            title: 'TV displays',      subtitle: "What's on the studio TVs: view and clear" },
]

export function homeTiles(profile, location) {
  if (!profile || !location) return []
  return TILES.filter((t) => canMobile(profile, t.perm, location))
}

// HOME-LOC.12 — the same false-affordance guard the /controls launcher applies
// (HOME-LOC.9b), for Home's ON-SITE tiles. Home renders the DETECTED studio,
// which is routinely not the app's activeLocation; timer/TV read
// activeLocation rather than a ?loc= override, so under a different studio's
// header they would command the other gym silently. When you are standing at
// your activeLocation they are correctly targeted and stay.
// Follow-up: make timer/TV loc-aware and this filter becomes a no-op.
/** Tiles safe to offer for `location` when the app's activeLocation is `activeLocationId`. */
export function safeHomeTiles(profile, location, activeLocationId) {
  return homeTiles(profile, location).filter((t) => t.locAware || location?.id === activeLocationId)
}

// PHONEHOME.1 — the coach's next shift: the earliest one that has not ended
// yet (in progress counts), from the shifts Home already loads. Phone-local
// time, like shift_date itself (dates.js isoDate). An end at or before the
// start ends the next day (payroll's rule). Untimed shifts are skipped: there
// is nothing to say about "next" without a time.
function atLocal(iso, hhmm) {
  const d = parseIsoDate(iso)
  const m = String(hhmm || '').match(/^(\d{2}):(\d{2})/)
  if (!d || !m) return null
  d.setHours(Number(m[1]), Number(m[2]), 0, 0)
  return d
}

/** When one shift starts and ends, phone-local, or null when it has no times. */
export function shiftSpan(shift) {
  const start = atLocal(shift?.shift_date, effShiftStart(shift))
  const end = atLocal(shift?.shift_date, effShiftEnd(shift))
  if (!start || !end) return null
  return { start, end: end <= start ? addDays(end, 1) : end }
}

/**
 * @param {object[]} shifts  /api/schedule/shifts rows (shift_date + times)
 * @param {Date} [now]
 * @returns {{ shift: object, dayLabel: string, time: string, inProgress: boolean } | null}
 */
export function nextShift(shifts, now = new Date()) {
  const todayIso = isoDate(now)
  let best = null
  for (const s of shifts || []) {
    const span = shiftSpan(s)
    if (!span || span.end <= now) continue
    if (!best || span.start < best.start) best = { s, start: span.start }
  }
  if (!best) return null
  const tomorrowIso = isoDate(addDays(parseIsoDate(todayIso), 1))
  const iso = best.s.shift_date
  return {
    shift: best.s,
    dayLabel: iso === todayIso ? 'Today' : iso === tomorrowIso ? 'Tomorrow' : shortDate(parseIsoDate(iso)),
    time: shiftTimeLabel(best.s),
    inProgress: best.start <= now,
  }
}
