// PHONEMKT.1 — the pure side of the Ads report and Email results screens: how a
// figure is written and what is drawn. A figure that is not known is a dash,
// never a zero.
import { addDaysISO } from 'shared/zoned-time'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const known = (n) => n != null && Number.isFinite(Number(n))

export const count = (n) => (known(n) ? Number(n).toLocaleString('en-IE') : '–')
/** Whole euro without cents, anything else with both: €20, €11.50. */
export function euro(n) {
  if (!known(n)) return '–'
  const value = Math.round(Number(n) * 100) / 100
  const digits = Number.isInteger(value) ? 0 : 2
  return `€${value.toLocaleString('en-IE', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
}
/** A share from 0 to 1 as a percentage. */
export const share = (rate) => (known(rate) ? `${Number((Number(rate) * 100).toFixed(1))}%` : '–')
export const plural = (n, one, many = `${one}s`) => `${count(n)} ${Number(n) === 1 ? one : many}`

/** 'YYYY-MM-DD' to '24 Dec': string work on a calendar day, never a Date. */
export function dayLabel(day) {
  if (typeof day !== 'string' || day.length < 10) return ''
  return `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`
}

/**
 * The report's trend with the quiet days put back. The server sends only days
 * that had spend or a booking, and bars side by side must be days side by side.
 * @param {{ date: string, spend: number, bookings: number }[]} trend oldest first
 */
export function everyDay(trend) {
  const rows = Array.isArray(trend) ? trend : []
  if (rows.length === 0) return []
  const byDate = new Map(rows.map((r) => [r.date, r]))
  const last = rows[rows.length - 1].date
  const out = []
  for (let d = rows[0].date; d <= last && out.length < 100; d = addDaysISO(d, 1)) {
    out.push(byDate.get(d) || { date: d, spend: 0, bookings: 0 })
  }
  return out
}

/** The day with the most, or null when every day is zero. */
export function bestDay(days, field) {
  let best = null
  for (const d of days) if (Number(d[field]) > Number(best?.[field] ?? 0)) best = d
  return best
}

/** The index of the stage that loses the most people, or -1. */
export function biggestDrop(stages) {
  let at = -1
  let most = 0
  stages.forEach((s, i) => { if (i > 0 && s.dropFromPrev > most) { most = s.dropFromPrev; at = i } })
  return at
}

/** An ad that is known and not running. */
export const notRunning = (ad) => Boolean(ad?.status && ad.status !== 'ACTIVE')

const STATUS = {
  sending: { tone: 'apricot', label: 'Sending' },
  failed: { tone: 'rose', label: 'Failed' },
  cancelled: { tone: 'rose', label: 'Stopped' },
}
/** The tag an email needs, or null for one that simply went out. */
export const emailStatusTag = (status) => STATUS[status] || null

/** The line under an email in the list. */
export function emailSummary(email) {
  if (!email?.sent) return 'Nobody was sent this'
  return `${count(email.sent)} sent · ${share(email.open_rate)} opened · ${share(email.click_rate)} clicked`
}

/** A link without its scheme, so the part that differs is in view. */
export const shortLink = (url) => String(url ?? '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
