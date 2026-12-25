// INCPLAN.2 — the plan-state and period rules the server and the plan page share. Pure: no imports,
// so client components can use it too.

const pad = (n) => String(n).padStart(2, '0')
const QUARTER = /^(\d{4})-Q([1-4])$/
const MONTH = /^(\d{4})-(\d{2})$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

/**
 * 'ended' when the status says so or the last day (ends_on) has passed; 'ending' while that last day
 * is today or later; else 'active'. `today` is the studio's own day ('YYYY-MM-DD', see planToday).
 */
export function planState(plan, today) {
  if (plan.status === 'ended') return 'ended'
  if (plan.ends_on) return plan.ends_on < today ? 'ended' : 'ending'
  return 'active'
}

/** The first day of the calendar quarter a day ('YYYY-MM-DD') or month ('YYYY-MM') falls in. */
function quarterFirstDay(dayOrMonth) {
  const y = String(dayOrMonth).slice(0, 4)
  const m = Number(String(dayOrMonth).slice(5, 7))
  return `${y}-${pad(Math.floor((m - 1) / 3) * 3 + 1)}-01`
}

/**
 * The day whose terms judge a figure for a month, a quarter or an event: the first day of the quarter
 * the period (or the event's day) falls in. Scoring reads a quarter on the terms in force on its first
 * day (scoreQuarter), so writeInput, its shared targets and Needs you ask the same day, and a version
 * that starts mid-quarter never leaves the quarter unscoreable. Null for any other period (a debt
 * figure, the base rise): the caller uses today.
 * @param {string} period   'YYYY-Qn', 'YYYY-MM', 'event:<id>', …
 * @param {string|null} [eventDay]  the event's race_date, for an 'event:' period
 */
export function termsDayForPeriod(period, eventDay = null) {
  const p = String(period ?? '')
  const q = QUARTER.exec(p)
  if (q) return `${q[1]}-${pad((Number(q[2]) - 1) * 3 + 1)}-01`
  if (MONTH.test(p)) return quarterFirstDay(p)
  if (p.startsWith('event:')) return typeof eventDay === 'string' && DAY.test(eventDay) ? quarterFirstDay(eventDay) : null
  return null
}

/**
 * INCPLAN.3 — whether any day of [from, to] ('YYYY-MM-DD', both included) is inside the plan's span
 * (starts_on..ends_on, both included; no ends_on runs on). The one overlap rule: quarterSpan, the
 * inputs route, Needs you and the locks all ask it. starts_on is NOT NULL (mig 917); a plan without
 * one (a test's) is taken as unbounded, as quarterSpan takes it.
 */
export function periodInSpan(plan, from, to) {
  return (!plan?.starts_on || to >= plan.starts_on) && (!plan?.ends_on || from <= plan.ends_on)
}

/** The last day of the month starting `first` ('YYYY-MM-01'). */
const monthLastDay = (first) => new Date(Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)), 0)).toISOString().slice(0, 10)

/**
 * INCPLAN.3 — the part of a calendar quarter ('YYYY-Qn') inside a plan's span (starts_on..ends_on,
 * both included): its first and last day there, and the quarter's months ('YYYY-MM-01') with any day
 * inside it (a plan starting 15 February has February; one ending 15 November has November). Null
 * when no day of the quarter is in the span. Scoring, the locks, Needs you and the forms all take a
 * plan's quarter from here, so a plan that starts or ends mid-quarter is asked for, scored and locked
 * over the same months.
 * @param {{ starts_on: string, ends_on?: string|null }} plan
 * @returns {{ from: string, to: string, months: string[] }|null}
 */
export function quarterSpan(plan, key) {
  const q = QUARTER.exec(String(key))
  if (!q) throw new TypeError(`incentive periods: not a quarter: ${key}`)
  const first = (Number(q[2]) - 1) * 3 + 1
  const months = [0, 1, 2].map((i) => `${q[1]}-${pad(first + i)}-01`)
  const qFrom = months[0]
  const qTo = monthLastDay(months[2])
  if (!periodInSpan(plan, qFrom, qTo)) return null
  const from = plan?.starts_on && plan.starts_on > qFrom ? String(plan.starts_on).slice(0, 10) : qFrom
  const to = plan?.ends_on && plan.ends_on < qTo ? String(plan.ends_on).slice(0, 10) : qTo
  return { from, to, months: months.filter((m) => monthLastDay(m) >= from && m <= to) }
}

/** The quarter's months ('YYYY-MM-01') inside the plan's span (quarterSpan); none when it is outside. */
export function spanMonths(plan, key) {
  return quarterSpan(plan, key)?.months ?? []
}

/** The first day of the month after the one starting `first` ('YYYY-MM-01' → 'YYYY-MM-01'). */
export function nextMonth(first) {
  const y = Number(String(first).slice(0, 4))
  const m = Number(String(first).slice(5, 7))
  return m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`
}

/** The quarter after `key` ('YYYY-Qn' → 'YYYY-Qn'). */
export function nextQuarter(key) {
  const y = Number(String(key).slice(0, 4))
  const q = Number(String(key).slice(6))
  return q === 4 ? `${y + 1}-Q1` : `${y}-Q${q + 1}`
}
