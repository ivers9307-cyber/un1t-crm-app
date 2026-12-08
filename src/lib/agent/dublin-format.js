// MIA-REVIEW.3 — the agent's ONE class-time formatter.
//
// Lived in booking-tools.js, which statically imports @/lib/glofox — so
// account-tools.js (deliberately test-loadable without the Next runtime)
// could not reuse it and kept handing the model a raw UTC ISO string. That
// is the documented mis-hour bug: a 7am summer class relayed as "6am"
// (live test 2026-06-12). Both files now import from here; booking-tools
// re-exports it so its public surface is unchanged.
//
// TZ.5 — the label is the STUDIO's wall clock (the conversation location's
// zone, carried on the tool context as ctx.zone), no longer Dublin for every
// studio. The file keeps its name (renaming it is churn); the Intl options are
// unchanged, so a Europe/Dublin label is byte-identical to before.
import { DEFAULT_TZ, addDaysISO, dayStrIn } from '@/lib/location-time'

const CLASS_TIME_OPTS = {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
}

/**
 * Format a unix-seconds instant as a wall-clock label in the studio's zone
 * that the model can relay verbatim, e.g. "Sat 13 Jun, 07:00". Glofox
 * time_start is an absolute instant; the model must never do timezone math.
 * The zone is explicit, so the machine's TZ is irrelevant. Pure.
 * @param {number} unixSec
 * @param {string} [zone] the location's IANA zone
 */
export function formatClassTime(unixSec, zone = DEFAULT_TZ) {
  const parts = {}
  for (const p of classTimeParts(new Date(unixSec * 1000), zone)) {
    parts[p.type] = p.value
  }
  return `${parts.weekday} ${parts.day} ${parts.month}, ${parts.hour}:${parts.minute}`
}

// One cached formatter per zone (the label needs formatToParts, which
// formatInZone does not expose). Keys are canonical zones from
// zoneOfLocation/getLocationZone, so the map is bounded by the IANA set.
const _fmts = new Map()
function classTimeParts(date, zone) {
  let f = _fmts.get(zone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-IE', { ...CLASS_TIME_OPTS, timeZone: zone })
    _fmts.set(zone, f)
  }
  return f.formatToParts(date)
}

// MIATIME.1: which day a class is on, worked out here and never by the model.
//
// The label says "Sun 14 Jun, 08:00"; whether that is today, tomorrow or later
// was left to the model, counting from a prompt that gave the date and no time
// of day. The nightly reviewer's largest theme was a muddled date. The day is
// now a field on the row, counted on the studio's calendar from the turn's own
// clock (the one the prompt's "Time now" line is rendered from).

/**
 * 'today' or 'tomorrow' when the class starts on that calendar day in the
 * studio's zone, else null (a later day, an earlier day, or no usable clock).
 * Calendar days, not hours: 23:50 to 00:10 is tomorrow. Pure.
 * @param {number} startMs the class start, epoch ms
 * @param {number} nowMs the turn's clock, epoch ms
 * @param {string} [zone] the studio's IANA zone
 * @returns {'today'|'tomorrow'|null}
 */
export function classDayWord(startMs, nowMs, zone = DEFAULT_TZ) {
  if (typeof startMs !== 'number' || typeof nowMs !== 'number') return null
  if (!Number.isFinite(startMs) || !Number.isFinite(nowMs)) return null
  const today = dayStrIn(nowMs, zone)
  const day = dayStrIn(startMs, zone)
  if (day === today) return 'today'
  if (day === addDaysISO(today, 1)) return 'tomorrow'
  return null
}

/**
 * The field to spread into a class or booking row: `{ day: 'today' }`,
 * `{ day: 'tomorrow' }`, or nothing for any other day. A row with no `day` is
 * on a later date; the prompt says so in the same words. Pure.
 */
export function classDayMark(startMs, nowMs, zone = DEFAULT_TZ) {
  const day = classDayWord(startMs, nowMs, zone)
  return day ? { day } : {}
}

/**
 * The clock a tool reads: the turn's own (`ctx.nowMs`, set once when the turn
 * builds its prompt) so a row's day and the prompt's "Today's date" can never
 * disagree across midnight; the machine's when a caller has no turn.
 */
export function turnNowMs(ctx) {
  return typeof ctx?.nowMs === 'number' && Number.isFinite(ctx.nowMs) ? ctx.nowMs : Date.now()
}
