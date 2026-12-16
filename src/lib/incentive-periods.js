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
