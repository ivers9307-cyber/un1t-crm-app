// INCPLAN.3 — what a plan pays for a month. Pure, so the web page and the phone agree.
// Unknown is never zero: a paid tier that could not be read makes the tier line and the total null.
import { yearBonus } from './incentive-scoring'

/** Whole cents: scoring returns floats and money leaves the server rounded. */
export const roundCents = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 100) / 100 : null)

/**
 * The base for a month: the terms' base, plus the base rise from the month AFTER the day it was
 * delivered (a rise delivered mid-month starts next month). No delivery, no rise.
 * @param {object} terms
 * @param {string} month 'YYYY-MM-01'
 * @param {{ delivered_on: string }|null|undefined} baseRise
 */
export function baseFor(terms, month, baseRise) {
  const amount = terms.base_rise?.amount
  if (!baseRise?.delivered_on || typeof amount !== 'number') return terms.base
  return String(month).slice(0, 7) > String(baseRise.delivered_on).slice(0, 7) ? terms.base + amount : terms.base
}

/**
 * The month's pay: base, plus the tier's supplement. A locked part sits inside the supplement of
 * the tier it came from (never added on top) and stays when the tier later drops, so the higher of
 * the two counts. Whole cents. `base` comes from baseFor().
 */
export function provisionalPay(terms, paidTier, lockedSupplement, { base } = {}) {
  const baseAmount = base ?? terms.base
  // An unknown tier is never paid as tier 0: the supplement and total are unknown (null), not the base alone.
  if (paidTier === null || paidTier === undefined) return { base: roundCents(baseAmount), supplement: null, total: null }
  const supplement = terms.tiers.find((t) => t.tier === paidTier)?.supplement ?? 0
  const paid = Math.max(supplement, lockedSupplement || 0)
  return { base: roundCents(baseAmount), supplement: roundCents(paid), total: roundCents(baseAmount + paid) }
}

/** A debt milestone is due the month after it was confirmed: 'YYYY-MM-DD' -> 'YYYY-MM-01'. */
export function milestoneDueMonth(confirmedOn) {
  const [y, m] = String(confirmedOn).slice(0, 7).split('-').map(Number)
  const next = m === 12 ? [y + 1, 1] : [y, m + 1]
  return `${next[0]}-${String(next[1]).padStart(2, '0')}-01`
}

/**
 * Everything a plan holder is due for a month, as lines. The tier line is what provisionalPay gives;
 * each milestone confirmed in the month before is a line of its own at the plan's per-milestone amount.
 * @returns {{ lines: Array<{ kind: 'base'|'tier'|'milestone', label: string, amount: number|null }>, total: number|null }}
 */
export function monthPayDue(terms, { month, paidTier, lockedSupplement, baseRise, milestonesConfirmed = [] }) {
  const pay = provisionalPay(terms, paidTier, lockedSupplement, { base: baseFor(terms, month, baseRise) })
  const lines = [
    { kind: 'base', label: 'Base', amount: pay.base },
    { kind: 'tier', label: paidTier === null || paidTier === undefined ? 'Tier supplement' : `Tier ${paidTier} supplement`, amount: pay.supplement },
  ]
  const monthKey = String(month).slice(0, 7)
  const per = terms.debt?.per_milestone
  const dueNow = terms.debt && typeof per === 'number'
    ? [...milestonesConfirmed]
        .filter((e) => e?.confirmed_on && milestoneDueMonth(e.confirmed_on).slice(0, 7) === monthKey)
        .sort((a, b) => a.n - b.n)
    : []
  for (const e of dueNow) lines.push({ kind: 'milestone', label: `Debt milestone ${e.n}`, amount: roundCents(per) })
  const total = pay.total === null ? null : roundCents(pay.total + dueNow.length * per)
  return { lines, total }
}

/** The year's KPI bonus once all four quarters are locked (capped at the plan maximum), else null. */
export function yearBonusDue(terms, quarterTotals, { allLocked } = {}) {
  if (!allLocked) return null
  return yearBonus(terms, quarterTotals)
}
