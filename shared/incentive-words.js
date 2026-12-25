// INCPLAN.3 — how a staff incentive plan says a figure, on the web pages and the phone screens alike
// (src/components/incentives/format.js re-exports these; mobile/app/(staff)/plan reads them here).
// Pure: no icon, no colour class, no clock. Unknown (null) is never zero: it has words of its own.
// Nothing here names a payout month: the KPI bonus is worked out once the year's quarters are signed off.

export const NOT_TRACKED = 'Not tracked yet'
export const AWAITING = 'Awaiting sign-off'
export const NOT_KNOWN = 'Not known yet'
export const WORKED_OUT = "Worked out once the year's quarters are signed off."

// Built on first use, never at module load: this module rides every phone's bundle, and an engine
// whose Intl cannot make a currency format must not fail the import (mobile/lib/cars-api.js does the same).
let euroFmt = null
function formatEuro(n) {
  try {
    if (euroFmt === null) euroFmt = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' })
    return euroFmt.format(n)
  } catch {
    return `€${n}`
  }
}
/** Money from the routes is in euro, rounded to the cent. Null is not known, never €0. */
export const euro = (n) => (typeof n === 'number' && Number.isFinite(n) ? formatEuro(n) : null)

// KPIs whose figure is a percentage of something (events and cleanliness included).
export const PERCENT_KPIS = new Set(['churn', 'trial_conversion', 'attendance', 'arrears', 'cost_control', 'events', 'cleanliness'])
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
 * Whether a KPI's figure waits on a person (so a null level is "Awaiting sign-off"): one typed in
 * (ENTERED_KPIS), or one the terms score pass or fail.
 * @param {{ key?: string, direction?: string }|null|undefined} kpi  the KPI with its terms' direction
 */
export const kpiWaitsOnPerson = (kpi) => kpi?.direction === 'pass_fail' || isEnteredKpi(kpi?.key)

/**
 * The status of one KPI cell in words, with a tone the screen colours (never colour alone).
 * @param {string|null} level  'none' | 'threshold' | 'target' | 'stretch' | null
 * @param {{ entered?: boolean, passFail?: boolean }} [opts]  a KPI typed in (ENTERED_KPIS) with no
 *   level waits on a person ("Awaiting sign-off"); a measured one was not read ("Not tracked yet").
 *   `passFail` is the older name for `entered`.
 * @returns {{ words: string, tone: 'good'|'half'|'below'|'waiting'|'unknown' }}
 */
export function kpiStatusWords(level, { entered = false, passFail = false } = {}) {
  if (level === 'target' || level === 'stretch') return { words: 'On target', tone: 'good' }
  if (level === 'threshold') return { words: 'Earning half', tone: 'half' }
  if (level === 'none') return { words: 'Below threshold', tone: 'below' }
  if (entered || passFail) return { words: AWAITING, tone: 'waiting' }
  return { words: NOT_TRACKED, tone: 'unknown' }
}

// Periods in words. Pure string work on the period keys ('YYYY-MM', 'YYYY-Qn', 'YYYY-MM-DD'), so no
// clock or zone is involved.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** '2027-01' (or '2027-01-01') → 'January 2027'. */
export const monthLabel = (ym) => `${MONTHS[Number(String(ym).slice(5, 7)) - 1]} ${String(ym).slice(0, 4)}`
/** '2027-01-31' → '31 January 2027'. */
export const dayLabel = (day) => `${Number(String(day).slice(8, 10))} ${monthLabel(day)}`
/** '2027-Q1' → 'Q1 2027'. */
export const quarterLabel = (key) => `${String(key).slice(5)} ${String(key).slice(0, 4)}`

/** A month-end count a month_figure stands in for, in words (the lock panel, the forms and Needs you). */
export const MEASURE_WORDS = {
  qualifying: 'qualifying members',
  active: 'active members',
  behind: 'members behind on payment',
  cancellations: 'cancellations',
  start_active: 'members at the start of the month',
}

/**
 * The KPI bonus so far in words: the closed quarters' totals over the quarters the plan covers in the
 * year (`of`: four, or fewer for a plan that started or ended during it), capped; the words name that
 * count ("after 1 of 3 quarters"). None closed yet: it starts after the first quarter; the entered
 * figures not read: not known; a closed quarter with no total: awaiting sign-off. Never €0 for unknown.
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

/** The tier being paid: 'Base' (0), 'Tier n', or null when it is not known. */
export function paidTierWords(tier) {
  if (typeof tier !== 'number') return null
  return tier === 0 ? 'Base' : `Tier ${tier}`
}

/** A pay due month's state and the tier it is paid at (`paid_tier`, never the tier it reached). */
export function payDueMonthNote(month) {
  const state = month?.status === 'locked' ? 'Locked' : 'Provisional'
  return `${state} · Tier paid: ${paidTierWords(month?.paid_tier) ?? NOT_KNOWN}`
}

/**
 * The next tier in words: what it would add a month, the top tier, or not known.
 * @param {{ tier: number, rise: number }|null} nextTier  nextTierRise()'s answer; null at the top tier
 * @param {number|null} paidTier  null when not known
 */
export function nextTierWords(nextTier, paidTier) {
  if (typeof paidTier !== 'number') return NOT_KNOWN
  if (!nextTier) return 'Top tier'
  if (nextTier.rise > 0) return `+${euro(nextTier.rise)} a month at Tier ${nextTier.tier}`
  return `Tier ${nextTier.tier} adds nothing: the locked part already covers it`
}

/** A plan list row's state: "Ends on {day}" while the last day is still to come, "Ended" once it has passed. */
export function planStateLabel(row) {
  if (row?.state === 'ending') return row.ends_on ? `Ends on ${dayLabel(row.ends_on)}` : null
  if (row?.state === 'ended') return 'Ended'
  return null
}

/** What "Pay now" says for a plan that has ended: it pays nothing now, so never a figure for today. */
export const ENDED = 'Ended'

/** An ended plan's last day in words, or null when it has none. */
export const lastDayNote = (plan) => (plan?.ends_on ? `Last day ${dayLabel(plan.ends_on)}` : null)

/** The profit check by its state only: passed, missed or not entered. Never its minimum or result. */
export function profitCheckWords(passed) {
  if (passed === true) return 'Passed'
  if (passed === false) return 'Missed'
  return 'Not entered yet'
}

/** A quarter's KPI total: its amount, a missed profit gate, or awaiting sign-off (never €0 for unknown). */
export function quarterTotalWords(quarter) {
  const gate = quarter?.profit_gate?.passed ?? null
  if (quarter?.quarter_total === 0 && gate === false) return 'Profit gate missed'
  return euro(quarter?.quarter_total) ?? AWAITING
}
