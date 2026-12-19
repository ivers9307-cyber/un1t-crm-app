// PUSH-HISTORY.1 — how the Notifications screen lays out a person's push
// history: rows grouped by day (Today, Yesterday, then the date), each with
// its time. Pure: no React Native import, so it is unit-tested under Node.
//
// DAYS AND TIMES ARE THE VIEWER'S OWN. A push is a moment, not a studio
// record: "Today" is the day on the phone in the person's hand, and the time
// is the phone's clock and locale (toLocale… with no zone, the same as the
// mail list and dates.js). Nothing here names a time zone.
import { isoDate, addDays } from './dates'

const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate())

function instant(iso) {
  if (typeof iso !== 'string' || !iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d
}

/**
 * The time of day a push was sent, on the viewer's own clock. '' when the
 * timestamp cannot be read.
 *
 * @param {string} iso
 * @returns {string}
 */
export function notificationTime(iso) {
  const d = instant(iso)
  return d ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : ''
}

/**
 * The heading of a day in the list: Today, Yesterday, then the date (with the
 * year only when it is not this year's).
 *
 * @param {Date} day  any moment of that day
 * @param {Date} [now]
 * @returns {string}
 */
export function notificationDayLabel(day, now = new Date()) {
  const key = isoDate(day)
  if (key === isoDate(now)) return 'Today'
  if (key === isoDate(addDays(dayStart(now), -1))) return 'Yesterday'
  const options = { weekday: 'short', day: 'numeric', month: 'short' }
  if (day.getFullYear() !== now.getFullYear()) options.year = 'numeric'
  return day.toLocaleDateString(undefined, options)
}

/**
 * Group history rows by the viewer's calendar day, keeping the order they
 * came in (the server sends newest first).
 *
 * A push stamped later than now (the phone's clock is behind the server's)
 * is filed under Today: a time that looks a little odd beats a "tomorrow"
 * heading. A row whose timestamp cannot be read is kept, under "Earlier",
 * rather than hidden.
 *
 * @param {Array<object> | null | undefined} rows
 * @param {Date} [now]
 * @returns {Array<{ key: string, label: string, items: Array<object & { time: string }> }>}
 */
export function groupNotificationsByDay(rows, now = new Date()) {
  const groups = []
  const byKey = new Map()
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== 'object' || !row.id) continue
    const sent = instant(row.created_at)
    let key = 'unknown'
    let label = 'Earlier'
    if (sent) {
      const day = sent.getTime() > now.getTime() ? now : sent
      key = isoDate(day)
      label = notificationDayLabel(day, now)
    }
    let group = byKey.get(key)
    if (!group) {
      group = { key, label, items: [] }
      byKey.set(key, group)
      groups.push(group)
    }
    group.items.push({ ...row, time: notificationTime(row.created_at) })
  }
  return groups
}

/**
 * Add a later page to the rows already shown. A row already on screen is not
 * added twice (the same id), so a page asked for twice cannot double the list.
 *
 * @param {Array<object> | null | undefined} shown
 * @param {Array<object> | null | undefined} page
 * @returns {Array<object>}
 */
export function appendNotifications(shown, page) {
  const out = Array.isArray(shown) ? [...shown] : []
  const seen = new Set(out.map((row) => row?.id))
  for (const row of Array.isArray(page) ? page : []) {
    if (!row || typeof row !== 'object' || !row.id || seen.has(row.id)) continue
    seen.add(row.id)
    out.push(row)
  }
  return out
}

/**
 * What a screen reader says for a row.
 *
 * @param {{ title?: string, body?: string | null, time?: string }} row
 * @param {string} dayLabel
 * @returns {string}
 */
export function notificationRowLabel(row, dayLabel) {
  const when = [dayLabel, row?.time].filter(Boolean).join(' at ')
  return [row?.title, row?.body, when].filter((part) => typeof part === 'string' && part.trim()).join('. ')
}
