// INCPLAN.1 — how the plan pages say a figure. Unknown (null) is never zero: it has words of its own.
import { CheckCircle2, CircleDot, MinusCircle, HelpCircle, Hourglass, TrendingUp } from 'lucide-react'

// INCPLAN.3 — the words themselves live in shared/incentive-words.js, so the phone's plan screens say
// exactly what these pages say. This module re-exports them and adds the web-only pieces: an icon and
// a colour class for each KPI status, and the period arithmetic the entry and lock panels use.
import { kpiStatusWords } from '@shared/incentive-words'

export {
  NOT_TRACKED, AWAITING, NOT_KNOWN, WORKED_OUT, euro, PERCENT_KPIS, isPercentKpi, formatKpiValue,
  KPI_LABELS, kpiLabel, ENTERED_KPIS, isEnteredKpi, kpiWaitsOnPerson, nextTierWords, kpiStatusWords, monthLabel, dayLabel, quarterLabel,
  bonusWords, paidTierWords, planStateLabel, profitCheckWords, quarterTotalWords, MEASURE_WORDS,
} from '@shared/incentive-words'

const STATUS_LOOK = {
  good: { Icon: CheckCircle2, tone: 'bg-green-500/10 text-green-700' },
  half: { Icon: TrendingUp, tone: 'bg-amber-500/10 text-amber-700' },
  below: { Icon: MinusCircle, tone: 'bg-red-500/10 text-red-700' },
  waiting: { Icon: Hourglass, tone: 'bg-blue-500/10 text-blue-700' },
  unknown: { Icon: HelpCircle, tone: 'bg-gray-500/10 text-gray-700' },
}

/**
 * The status of one KPI cell: an icon and words, never colour alone. The words are kpiStatusWords'.
 * @param {string|null} level  'none' | 'threshold' | 'target' | 'stretch' | null
 * @param {{ entered?: boolean, passFail?: boolean }} [opts]  see kpiStatusWords
 */
export function kpiStatus(level, opts = {}) {
  const { words, tone } = kpiStatusWords(level, opts)
  return { words, ...STATUS_LOOK[tone] }
}

export { CircleDot }

// INCPLAN.2 — period arithmetic for the entry and lock panels (the labels are in shared/incentive-words).
// Pure string work on the period keys ('YYYY-MM', 'YYYY-Qn', 'YYYY-MM-DD'), so no clock or zone is involved.
const pad = (n) => String(n).padStart(2, '0')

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
