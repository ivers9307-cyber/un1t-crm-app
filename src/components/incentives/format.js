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

/**
 * The status of one KPI cell: an icon and words, never colour alone.
 * @param {string|null} level  'none' | 'threshold' | 'target' | 'stretch' | null
 * @param {{ passFail?: boolean }} [opts]  a sign-off KPI with no result waits on a person
 */
export function kpiStatus(level, { passFail = false } = {}) {
  if (level === 'target' || level === 'stretch') return { words: 'On target', Icon: CheckCircle2, tone: 'bg-green-500/10 text-green-700' }
  if (level === 'threshold') return { words: 'Earning half', Icon: TrendingUp, tone: 'bg-amber-500/10 text-amber-700' }
  if (level === 'none') return { words: 'Below threshold', Icon: MinusCircle, tone: 'bg-red-500/10 text-red-700' }
  if (passFail) return { words: AWAITING, Icon: Hourglass, tone: 'bg-blue-500/10 text-blue-700' }
  return { words: NOT_TRACKED, Icon: HelpCircle, tone: 'bg-gray-500/10 text-gray-700' }
}

export { CircleDot }
