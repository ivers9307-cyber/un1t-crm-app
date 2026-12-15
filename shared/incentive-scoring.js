// Incentive plan scoring: pure functions, no imports. The web page, the month
// lock and the phone screen all call these, so they give one answer.
// Months are 'YYYY-MM' (or 'YYYY-MM-DD', first seven characters used).

export const LEVEL_PAYOUT = { none: 0, threshold: 0.5, target: 1, stretch: 1.2 }

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)

export function kpiLevel(kpi, value) {
  if (value === null || value === undefined) return null
  if (kpi.direction === 'pass_fail') {
    if (value === true) return 'target'
    if (value === false) return 'none'
    return null
  }
  if (!isNum(value)) return null
  const lower = kpi.direction === 'lower_better'
  const meets = (bar) => isNum(bar) && (lower ? value <= bar : value >= bar)
  if (meets(kpi.stretch)) return 'stretch'
  if (meets(kpi.target)) return 'target'
  if (meets(kpi.threshold)) return 'threshold'
  return 'none'
}

// combined: `values` is one number|boolean|null. per_studio_half: an object
// keyed by location id; every studio in it counts for an equal share. A studio
// with no figure makes `earned` null (not tracked), never 0.
// `level` is a single level for combined, an object keyed by location for
// per_studio_half. `byStudio` holds each studio's earned part.
export function kpiEarned(kpi, values, kpiMax) {
  const share = kpi.weight * kpiMax
  if (kpi.scope === 'combined') {
    const level = kpiLevel(kpi, values)
    return { level, earned: level === null ? null : share * LEVEL_PAYOUT[level] }
  }
  const entries = values && typeof values === 'object' ? Object.entries(values) : []
  if (entries.length === 0) return { level: {}, earned: null, byStudio: {} }
  const level = {}
  const byStudio = {}
  let earned = 0
  for (const [loc, v] of entries) {
    const l = kpiLevel(kpi, v)
    level[loc] = l
    byStudio[loc] = l === null ? null : (share / entries.length) * LEVEL_PAYOUT[l]
    if (byStudio[loc] === null) earned = null
    else if (earned !== null) earned += byStudio[loc]
  }
  return { level, earned, byStudio }
}

export function quarterScore(terms, valuesByKpi, { profitGatePassed } = {}) {
  const byKpi = {}
  let total = 0
  for (const kpi of terms.kpis) {
    const r = kpiEarned(kpi, valuesByKpi?.[kpi.key] ?? null, terms.kpi_max)
    byKpi[kpi.key] = r
    if (r.earned === null) total = null
    else if (total !== null) total += r.earned
  }
  if (profitGatePassed === false) return { byKpi, total: 0 }
  if (profitGatePassed !== true) return { byKpi, total: null }
  return { byKpi, total }
}

export function yearBonus(terms, quarterTotals) {
  if (!Array.isArray(quarterTotals) || quarterTotals.length === 0) return null
  if (quarterTotals.some((q) => !isNum(q))) return null
  const mean = quarterTotals.reduce((a, b) => a + b, 0) / quarterTotals.length
  return Math.min(mean, terms.kpi_max)
}

export function tierReached(terms, qualifyingByLocation) {
  const covered = new Set()
  for (const t of terms.tiers) for (const loc of Object.keys(t.thresholds)) covered.add(loc)
  for (const loc of covered) {
    if (!isNum(qualifyingByLocation?.[loc])) return null
  }
  let reached = 0
  for (const t of [...terms.tiers].sort((a, b) => a.tier - b.tier)) {
    if (Object.entries(t.thresholds).every(([loc, min]) => qualifyingByLocation[loc] >= min)) {
      reached = t.tier
    }
  }
  return reached
}

const monthKey = (m) => String(m).slice(0, 7)
const monthIndex = (m) => {
  const [y, mo] = monthKey(m).split('-').map(Number)
  return y * 12 + (mo - 1)
}
// A calendar quarter number counted from year 0.
const quarterOf = (idx) => Math.floor(idx / 3)

// months: [{ month, reached }] where `reached` is the tier at that month end
// (null = unknown). The tier reached sets the NEXT month's pay; two month ends
// in a row below the paid tier drop it by one; an unknown month changes
// nothing and cannot complete a lock. Two complete calendar quarters with the
// paid tier (after each month end) at least T lock half of tier T's supplement
// from the month after the second quarter; the lock never adds and never goes
// down.
export function tierHistory(terms, months) {
  const sorted = [...months].sort((a, b) => monthIndex(a.month) - monthIndex(b.month))
  const out = []
  const afterEnd = new Map() // month index -> { paid, known }
  let paid = 0
  let below = 0
  for (const { month, reached } of sorted) {
    const idx = monthIndex(month)
    out.push({ month, paidTier: paid, idx })
    const known = reached !== null && reached !== undefined
    if (known) {
      if (reached >= paid) {
        paid = reached
        below = 0
      } else {
        below += 1
        if (below >= 2) {
          paid -= 1
          below = 0
        }
      }
    }
    afterEnd.set(idx, { paid, known })
  }

  const halfOf = (tier) => (terms.tiers.find((t) => t.tier === tier)?.supplement ?? 0) / 2
  const quarterHolds = (q, tier) => {
    for (let i = q * 3; i < q * 3 + 3; i++) {
      const e = afterEnd.get(i)
      if (!e || !e.known || e.paid < tier) return false
    }
    return true
  }
  // lock effective month index -> amount
  const locks = []
  const quarters = new Set([...afterEnd.keys()].map(quarterOf))
  for (const q of quarters) {
    if (!quarters.has(q + 1)) continue
    for (const t of terms.tiers) {
      if (quarterHolds(q, t.tier) && quarterHolds(q + 1, t.tier)) {
        locks.push({ from: (q + 2) * 3, amount: halfOf(t.tier) })
      }
    }
  }
  return out.map(({ month, paidTier, idx }) => ({
    month,
    paidTier,
    lockedSupplement: locks.reduce((m, l) => (l.from <= idx ? Math.max(m, l.amount) : m), 0),
  }))
}
