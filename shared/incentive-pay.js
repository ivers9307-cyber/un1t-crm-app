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

/** A debt milestone is due the month after it was confirmed: 'YYYY-MM-DD' -> 'YYYY-MM-01'; null for anything else. */
export function milestoneDueMonth(confirmedOn) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(typeof confirmedOn === 'string' ? confirmedOn : '')
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  if (mo < 1 || mo > 12) return null
  const next = mo === 12 ? [y + 1, 1] : [y, mo + 1]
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
  // One line per milestone number: a duplicate entry keeps the earliest confirmation. An entry with
  // no readable date is skipped.
  const earliest = new Map()
  if (terms.debt) {
    for (const e of milestonesConfirmed || []) {
      if (!Number.isInteger(e?.n) || milestoneDueMonth(e.confirmed_on) === null) continue
      const have = earliest.get(e.n)
      if (!have || e.confirmed_on < have.confirmed_on) earliest.set(e.n, e)
    }
  }
  const dueNow = [...earliest.values()]
    .filter((e) => milestoneDueMonth(e.confirmed_on).slice(0, 7) === monthKey)
    .sort((a, b) => a.n - b.n)
  // An amount that is not a number is unknown, never dropped or zero.
  const perKnown = typeof per === 'number' && Number.isFinite(per)
  for (const e of dueNow) lines.push({ kind: 'milestone', label: `Debt milestone ${e.n}`, amount: perKnown ? roundCents(per) : null })
  const total = pay.total === null || (dueNow.length > 0 && !perKnown) ? null : roundCents(pay.total + dueNow.length * (perKnown ? per : 0))
  return { lines, total }
}

/**
 * The year's KPI bonus once all the plan's quarters in the year are locked (capped at the plan
 * maximum), else null. `of`: how many quarters of the year the plan's span reaches (yearBonus).
 */
export function yearBonusDue(terms, quarterTotals, { allLocked, of } = {}) {
  if (!Number.isInteger(of)) throw new TypeError('yearBonusDue: `of` must be the plan\'s quarters in the year')
  if (!allLocked) return null
  return yearBonus(terms, quarterTotals, { of })
}
