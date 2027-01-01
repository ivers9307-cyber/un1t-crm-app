// HANDOVER.1 — what the website and the phone both need to show a handover
// note and to write one. Pure: no reads. Who may do what is judged by the
// server (src/lib/shift-handovers.js).
import { addDaysISO, dayStrIn, formatInZone, timeLabelIn } from './zoned-time.js'

/** The database cap: CHECK shift_handovers_body_shape (mig 948). */
export const HANDOVER_MAX = 500
/** An unsorted note is shown this long. */
export const HANDOVER_SHOWN_DAYS = 7

/** Trimmed text, or null for blank / not a string. */
export function normaliseHandover(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  return text || null
}

/** When it was left, on the studio's own clock: "Today 13:52", "Yesterday 21:05", "Tue 29 Dec 13:52". */
export function handoverWhen(iso, zone, nowMs = Date.now()) {
  const day = dayStrIn(iso, zone)
  const today = dayStrIn(nowMs, zone)
  const label = day === today ? 'Today'
    : day === addDaysISO(today, -1) ? 'Yesterday'
      : formatInZone(iso, zone, { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '')
  return `${label} ${timeLabelIn(iso, zone)}`
}
