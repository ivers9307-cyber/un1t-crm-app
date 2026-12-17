// Incentive plan scoring: pure functions, no imports. The web page, the month
// lock and the phone screen all call these, so they give one answer.
// Months are 'YYYY-MM' (or 'YYYY-MM-DD', first seven characters used).

export const LEVEL_PAYOUT = { none: 0, threshold: 0.5, target: 1, stretch: 1.2 }

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)

export function kpiLevel(kpi, value) {
  if (value === null || value === undefined) return null
  // A level worked out elsewhere (events, cost control) is passed through.
  if (typeof value === 'object') return value.level ?? null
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

// leftOut: KPI keys with nothing to measure this quarter. Their weight is
// dropped and the rest scaled up so the quarter still tops out at kpi_max.
export function quarterScore(terms, valuesByKpi, { profitGatePassed, leftOut = [] } = {}) {
  const byKpi = {}
  let total = 0
  const dropped = terms.kpis.filter((k) => leftOut.includes(k.key)).reduce((a, k) => a + k.weight, 0)
  const scale = 1 / (1 - dropped)
  for (const kpi of terms.kpis) {
    if (leftOut.includes(kpi.key)) continue
    const scaled = dropped > 0 ? { ...kpi, weight: kpi.weight * scale } : kpi
    const r = kpiEarned(scaled, valuesByKpi?.[kpi.key] ?? null, terms.kpi_max)
    byKpi[kpi.key] = r
    if (r.earned === null) total = null
    else if (total !== null) total += r.earned
  }
  if (profitGatePassed === false) return { byKpi, total: 0 }
  if (profitGatePassed !== true) return { byKpi, total: null }
  return { byKpi, total }
}

// `of` (required): how many quarters of the year the plan's span reaches: four, unless it started
// or ended during the year (a plan from 1 May has three).
const requireOf = (fn, of) => {
  if (!Number.isInteger(of) || of < 0 || of > 4) throw new TypeError(`${fn}: \`of\` must be the plan's quarters in the year (0 to 4)`)
}

// The year's bonus: the mean of the quarters the plan covered in that year, capped; every one of
// them must be in.
export function yearBonus(terms, quarterTotals, { of } = {}) {
  requireOf('yearBonus', of)
  if (of === 0) return null
  if (!Array.isArray(quarterTotals) || quarterTotals.length !== of) return null
  if (quarterTotals.some((q) => !isNum(q))) return null
  const mean = quarterTotals.reduce((a, b) => a + b, 0) / quarterTotals.length
  return Math.min(mean, terms.kpi_max)
}

// Bonus so far in the year: closed quarters' totals over the plan's quarters in the year (`of`,
// required, as yearBonus), capped. `of` comes back so the words can say "1 of 3 quarters".
export function bonusSoFar(terms, quarterTotals, { of } = {}) {
  requireOf('bonusSoFar', of)
  const totals = Array.isArray(quarterTotals) ? quarterTotals : []
  if (totals.length === 0 || of === 0 || totals.some((q) => !isNum(q))) return { amount: null, quarters: totals.length, of }
  const sum = totals.reduce((a, b) => a + b, 0)
  return { amount: Math.min(sum / of, terms.kpi_max), quarters: totals.length, of }
}

export function meanOrNull(values) {
  if (!Array.isArray(values) || values.length === 0 || values.some((v) => !isNum(v))) return null
  return values.reduce((a, b) => a + b, 0) / values.length
}

// Events: events = [{ sales, cost|null }], a non-empty list. Any unknown cost
// makes the level unknown; a loss-making event scores none; otherwise the mean
// margin is scored, never below threshold.
export function eventsLevel(kpi, events) {
  if (events.some((e) => !isNum(e.cost))) return { level: null, figure: null }
  if (events.some((e) => e.sales < e.cost)) return { level: 'none', figure: null }
  const margins = events.filter((e) => e.sales > 0).map((e) => ((e.sales - e.cost) / e.sales) * 100)
  const figure = meanOrNull(margins)
  if (figure === null) return { level: 'threshold', figure: null }
  const level = kpiLevel({ ...kpi, direction: 'higher_better', threshold: null }, figure)
  return { level: level === 'none' ? 'threshold' : level, figure }
}

export function costControlLevel(kpi, input) {
  if (!input) return { level: null, figure: null }
  if (input.late_flagged === false || input.staff_costs_within_plan === false) {
    return { level: 'none', figure: input.on_time_pct ?? null }
  }
  return { level: kpiLevel(kpi, input.on_time_pct), figure: input.on_time_pct ?? null }
}

// A quarter's communication is met only when every month of it is. The caller passes the quarter's
// months inside the plan's span (three, or fewer for a plan that starts or ends mid-quarter).
export function communicationQuarter(months) {
  if (!Array.isArray(months) || months.length === 0) return null
  if (months.some((m) => m === false)) return false
  if (months.some((m) => m !== true)) return null
  return true
}

export const DEBT_STEP = 0.1

// Milestone n is reached when a balance falls n steps below the opening.
// Only confirmed milestones pay, and they stay once confirmed.
export function debtMilestones(terms, { opening, balances = [], confirmed = [] } = {}) {
  const debt = terms?.debt
  if (!debt || !isNum(opening)) return { reached: [], confirmed: [], earned: null }
  const reached = []
  for (let n = 1; n <= debt.milestones; n++) {
    const bar = opening * (1 - n * DEBT_STEP)
    if (balances.some((b) => isNum(b) && b <= bar + 1e-9)) reached.push(n)
  }
  const kept = confirmed.filter((n) => Number.isInteger(n) && n >= 1 && n <= debt.milestones)
  return { reached, confirmed: kept, earned: kept.length * debt.per_milestone }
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

// months: [{ month, reached, supplements? }] where `reached` is the tier at that month end
// (null = unknown). The tier reached sets the NEXT month's pay; two month ends
// in a row below the paid tier drop it by one; an unknown month changes
// nothing and cannot complete a lock. Two complete calendar quarters with the
// paid tier (after each month end) at least T lock half of tier T's supplement
// from the month after the second quarter; the lock never adds and never goes
// down. A month may carry `supplements` ({ [tier]: amount }, the terms in force that
// month): the lock is half the supplement in force in the second quarter's last
// month, falling back to `terms` when that month carries none.
export function tierHistory(terms, months) {
  const sorted = [...months].sort((a, b) => monthIndex(a.month) - monthIndex(b.month))
  const out = []
  const afterEnd = new Map() // month index -> { paid, known }
  const supplementsAt = new Map() // month index -> { [tier]: amount } in force that month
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
  for (const { month, supplements } of sorted) {
    if (supplements) supplementsAt.set(monthIndex(month), supplements)
  }

  const halfOf = (tier, idx) => {
    const inForce = supplementsAt.get(idx)?.[tier]
    return (inForce ?? terms.tiers.find((t) => t.tier === tier)?.supplement ?? 0) / 2
  }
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
        locks.push({ from: (q + 2) * 3, amount: halfOf(t.tier, (q + 2) * 3 - 1) })
      }
    }
  }
  return out.map(({ month, paidTier, idx }) => ({
    month,
    paidTier,
    lockedSupplement: locks.reduce((m, l) => (l.from <= idx ? Math.max(m, l.amount) : m), 0),
  }))
}
