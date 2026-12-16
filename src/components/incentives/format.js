// INCPLAN.1 — how the plan pages say a figure. Unknown (null) is never zero: it has words of its own.
import { CheckCircle2, CircleDot, MinusCircle, HelpCircle, Hourglass, TrendingUp } from 'lucide-react'

export const NOT_TRACKED = 'Not tracked yet'
export const AWAITING = 'Awaiting sign-off'
export const NOT_KNOWN = 'Not known yet'

const euroFmt = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' })
/** Money from the routes is already in whole cents. Null is not known, never €0. */
export const euro = (n) => (typeof n === 'number' && Number.isFinite(n) ? euroFmt.format(n) : null)

// KPIs whose figure is a percentage of something.
const PERCENT_KPIS = new Set(['churn', 'trial_conversion', 'attendance', 'arrears', 'cost_control', 'events', 'cleanliness'])
export const isPercentKpi = (key) => PERCENT_KPIS.has(key)

/** A KPI figure for display, or null when it is not a number (pass or fail has its own words). */
export function formatKpiValue(key, value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const n = Math.round(value * 10) / 10
  return PERCENT_KPIS.has(key) ? `${n}%` : String(n)
}

export const KPI_LABELS = {
  churn: 'Monthly churn',
  trial_conversion: 'Trial conversion',
  attendance: 'Class attendance',
  arrears: 'Payment arrears',
  events: 'Event margin',
  cost_control: 'Cost control',
  communication: 'Communication',
  cleanliness: 'Cleanliness',
  coaching: 'Coaching standards',
}
export const kpiLabel = (key) => KPI_LABELS[key] || key

// KPIs a person types in or signs off (incentive_inputs). A null one waits on that person; a null
// measured KPI is one the CRM could not read.
export const ENTERED_KPIS = new Set(['coaching', 'communication', 'cleanliness', 'cost_control', 'events'])
export const isEnteredKpi = (key) => ENTERED_KPIS.has(key)

/**
 * The status of one KPI cell: an icon and words, never colour alone.
 * @param {string|null} level  'none' | 'threshold' | 'target' | 'stretch' | null
 * @param {{ entered?: boolean, passFail?: boolean }} [opts]  a KPI typed in (ENTERED_KPIS) with no
 *   level waits on a person ("Awaiting sign-off"); a measured one was not read ("Not tracked yet").
 *   `passFail` is the older name for `entered`.
 */
export function kpiStatus(level, { entered = false, passFail = false } = {}) {
  if (level === 'target' || level === 'stretch') return { words: 'On target', Icon: CheckCircle2, tone: 'bg-green-500/10 text-green-700' }
  if (level === 'threshold') return { words: 'Earning half', Icon: TrendingUp, tone: 'bg-amber-500/10 text-amber-700' }
  if (level === 'none') return { words: 'Below threshold', Icon: MinusCircle, tone: 'bg-red-500/10 text-red-700' }
  if (entered || passFail) return { words: AWAITING, Icon: Hourglass, tone: 'bg-blue-500/10 text-blue-700' }
  return { words: NOT_TRACKED, Icon: HelpCircle, tone: 'bg-gray-500/10 text-gray-700' }
}

export { CircleDot }

// INCPLAN.2 — periods in words, for the quarter list and the entry panel. Pure string work on the
// period keys ('YYYY-MM', 'YYYY-Qn', 'YYYY-MM-DD'), so no clock or zone is involved.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const pad = (n) => String(n).padStart(2, '0')

/** '2027-01' (or '2027-01-01') → 'January 2027'. */
export const monthLabel = (ym) => `${MONTHS[Number(String(ym).slice(5, 7)) - 1]} ${String(ym).slice(0, 4)}`
/** '2027-01-31' → '31 January 2027'. */
export const dayLabel = (day) => `${Number(String(day).slice(8, 10))} ${monthLabel(day)}`
/** '2027-Q1' → 'Q1 2027'. */
export const quarterLabel = (key) => `${String(key).slice(5)} ${String(key).slice(0, 4)}`
/** '2027-Q2' → ['2027-04', '2027-05', '2027-06']. */
export function quarterMonths(key) {
  const first = (Number(String(key).slice(6)) - 1) * 3 + 1
  return [0, 1, 2].map((i) => `${String(key).slice(0, 4)}-${pad(first + i)}`)
}
/** The month after a day or month: '2027-12-10' → '2028-01'. */
export function nextMonth(ym) {
  const y = Number(String(ym).slice(0, 4))
  const m = Number(String(ym).slice(5, 7))
  return m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`
}

const WORKED_OUT = "Worked out once the year's quarters are signed off."

/**
 * The KPI bonus so far in words (INCPLAN.2), for the plan page and the list: the closed quarters'
 * totals over the quarters the plan covers in the year (`of`: four, or fewer for a plan that started
 * or ended during it), capped; the words name that count ("after 1 of 3 quarters"). None closed yet:
 * it starts after the first quarter; the entered figures not read: not known; a closed quarter with
 * no total: awaiting sign-off. Never €0 for unknown.
 * @param {{ amount: number|null, quarters?: number|null, of?: number|null }|null} bonusSoFar
 * @param {{ unreadable?: boolean }} [opts]  the entered figures (or the bonus) could not be read
 * @returns {{ value: string, note: string }}
 */
export function bonusWords(bonusSoFar, { unreadable = false } = {}) {
  const quarters = bonusSoFar?.quarters
  if (quarters === 0) return { value: 'Starts after the first quarter', note: WORKED_OUT }
  const amount = euro(bonusSoFar?.amount)
  const of = bonusSoFar?.of
  const after = typeof quarters !== 'number' ? ''
    : typeof of === 'number' ? `So far, after ${quarters} of ${of} quarters. `
      : `So far, after ${quarters} ${quarters === 1 ? 'quarter' : 'quarters'}. `
  if (amount === null && unreadable) return { value: NOT_KNOWN, note: `${after}The entered figures could not be read just now. ${WORKED_OUT}` }
  return { value: amount ?? AWAITING, note: `${after}${WORKED_OUT}` }
}
