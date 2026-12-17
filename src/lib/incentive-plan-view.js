// INCPLAN.1 — what a plan shows: the terms in force, the tier being paid, the pay and each KPI's
// level. Reads only; the scoring itself is shared/incentive-scoring.js. Unknown is never zero: a
// figure that could not be read is null, and a KPI with no figure earns null, not nothing.
import { kpiLevel, quarterScore, tierReached, tierHistory } from '@shared/incentive-scoring'
import { roundCents, baseFor, provisionalPay } from '@shared/incentive-pay'
import { getLocationZone, todayStrIn } from '@/lib/location-time'
import { logError } from '@/lib/log'
import { memberCountsOn, monthEndDay } from '@/lib/incentive-members'
import { inputKey } from '@/lib/incentive-input-keys'
import { nextMonth } from '@/lib/incentive-periods'

const VERSION_COLUMNS = 'id, plan_id, effective_from, terms, created_by, created_at'
// A month's stored row: its tier, and once locked its figures and pay (INCPLAN.3), read in place of a live read.
const RESULT_COLUMNS = 'plan_id, month, status, tier, figures, pay, locked_at'

// The KPIs the measures module reads from the platform; the rest are entered by hand (incentive-quarters.js).
export const MEASURE_FIELD = {
  churn: 'churnPct',
  arrears: 'arrearsPct',
  attendance: 'attendancePct',
  trial_conversion: 'trialPct',
}
// The raw counts (loadPlanMeasures `counts`) each KPI's rate is made of.
const MEASURE_COUNTS = { churn: 'churn', arrears: 'arrears', attendance: 'attendance', trial_conversion: 'trial' }

// The pure pay pieces live in shared/ so the phone uses the same ones; re-exported for every caller.
export { roundCents, baseFor, provisionalPay }

/** The studio's own day for a plan (its first studio); never throws. */
export async function planToday(db, plan, nowMs = Date.now()) {
  try {
    const zone = await getLocationZone(db, plan.location_ids?.[0], { nowMs })
    return todayStrIn(zone, nowMs)
  } catch (err) {
    logError('incentive-plan-view', 'zone read failed', { err })
    return todayStrIn(undefined, nowMs)
  }
}

/** The version in force on `today`: the latest that has started, else the earliest. */
export function currentVersion(versions, today) {
  const sorted = [...(versions || [])].sort((a, b) => String(a.effective_from).localeCompare(String(b.effective_from)))
  if (sorted.length === 0) return null
  const started = sorted.filter((v) => v.effective_from <= today)
  return started.length > 0 ? started[started.length - 1] : sorted[0]
}

/** Every version of the given plans, oldest first. Throws on a failed read. */
export async function loadVersions(db, planIds) {
  const out = []
  if (planIds.length === 0) return out
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('incentive_plan_versions')
      .select(VERSION_COLUMNS).in('plan_id', planIds).order('id').range(from, from + 999)
    if (error) throw new Error(`incentive plan versions read failed: ${error.message || error}`)
    out.push(...(data || []))
    if ((data || []).length < 1000) break
  }
  return out
}

/** Stored month results of the given plans. Throws on a failed read. */
export async function loadMonthResults(db, planIds) {
  const out = []
  if (planIds.length === 0) return out
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('incentive_month_results')
      .select(RESULT_COLUMNS).in('plan_id', planIds).order('id').range(from, from + 999)
    if (error) throw new Error(`incentive month results read failed: ${error.message || error}`)
    out.push(...(data || []))
    if ((data || []).length < 1000) break
  }
  return out
}

/** Every month from the plan's start up to, not including, the current month ('YYYY-MM-01'). */
export function pastMonths(startsOn, currentMonth) {
  const out = []
  for (let m = `${String(startsOn).slice(0, 7)}-01`; m < currentMonth; m = nextMonth(m)) out.push(m)
  return out
}

/** The latest qualifying count entered by hand (month_figure) for a studio and month; null when none. */
export function enteredQualifying(latest, locationId, month) {
  const v = latest?.get(inputKey('month_figure', locationId, String(month).slice(0, 7), 'qualifying'))?.value?.value
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/**
 * The tier each past month end reached: the month-end qualifying count per studio in its own zone,
 * and where the member record could not give one, the qualifying count entered by hand for it
 * (month_figure, from `latest`, latestInputs() of the plan's rows; null when they could not be read).
 * Still unknown is null. The ONE reader the plan page and the month snapshot share, so they agree on
 * the paid tier. On a failed read, `onError: 'null'` (the page) logs and answers null; `'throw'`
 * (the snapshot, which never stores a guess) throws.
 * @returns {(month: string) => Promise<number|null>}
 */
export function monthEndTier(db, plan, termsAt, zones, latest, { onError = 'null' } = {}) {
  return async (month) => {
    try {
      const day = monthEndDay(month)
      const qualifying = {}
      await Promise.all(plan.location_ids.map(async (loc) => {
        const c = await memberCountsOn(db, loc, day, { zone: zones.get(loc) })
        qualifying[loc] = c.ok && c.qualifying !== null ? c.qualifying : enteredQualifying(latest, loc, month)
      }))
      return tierReached(termsAt(day), qualifying)
    } catch (err) {
      if (onError === 'throw') throw err
      logError('incentive-plan-view', 'month end tier read failed', { err, month })
      return null
    }
  }
}

/** The zones of a plan's studios; a failed read leaves the map empty (counts then read as unknown). */
export async function planZones(db, plan, nowMs = Date.now()) {
  const zones = new Map()
  try {
    for (const loc of plan.location_ids) zones.set(loc, await getLocationZone(db, loc, { nowMs }))
  } catch (err) {
    logError('incentive-plan-view', 'zone read failed', { err })
  }
  return zones
}

/**
 * The tier history from the plan's first month to the current one, and what this month pays.
 * A past month end uses its LOCKED result's tier when there is one, else `pastReached(month)` (live,
 * with any entered figure), else null (unknown). A reopened month's row is provisional: its stored
 * tier is stale (the figures it was locked on may have been corrected), so it is read again. The paid tier is null (unknown, never tier 0)
 * when ANY past month is unknown: the tier is a chain of month ends, so an earlier unknown can still
 * move today's tier. (tierHistory's own neutral handling of an unknown month, for locks, is unchanged.)
 * A plan's first month has no past month and pays tier 0.
 * Each month's supplements come from the terms in force on its last day (`termsAt`), so a lock is
 * half the supplement of the terms in force when it was earned.
 * @param {(day: string) => object} termsAt the terms in force on a studio day
 * @param {{ starts_on: string }} plan
 * @param {Array<{ month: string, tier: number|null }>} results this plan's stored rows
 * @param {string} currentMonth 'YYYY-MM-01'
 * @param {number|null|undefined} liveReached the current month's tier from live figures
 * @param {((month: string) => Promise<number|null>)|null} pastReached live read for a past month; null to skip
 */
export async function buildHistory(termsAt, plan, results, currentMonth, liveReached, pastReached) {
  const stored = new Map((results || []).filter((r) => r.status === 'locked').map((r) => [String(r.month).slice(0, 7), r.tier]))
  const past = pastMonths(plan.starts_on, currentMonth)
  const reached = await Promise.all(past.map(async (m) => {
    const t = stored.get(m.slice(0, 7))
    if (t !== undefined && t !== null) return t
    return pastReached ? pastReached(m) : null
  }))
  const withTerms = (month, reachedTier) => {
    const t = termsAt(monthEndDay(month))
    return { month, reached: reachedTier, supplements: Object.fromEntries(t.tiers.map((x) => [x.tier, x.supplement])) }
  }
  const months = past.map((m, i) => withTerms(m, reached[i]))
  months.push(withTerms(currentMonth, liveReached ?? null))
  const history = tierHistory(termsAt(monthEndDay(currentMonth)), months)
  const row = history.find((h) => String(h.month).slice(0, 7) === currentMonth.slice(0, 7))
  const anyPastUnknown = reached.some((t) => t === null || t === undefined)
  return {
    history,
    // Each past month end's tier reached ('YYYY-MM-01' -> tier, null unknown), for the pay due list.
    reached: Object.fromEntries(past.map((m, i) => [m, reached[i] ?? null])),
    paidTier: anyPastUnknown ? null : (row?.paidTier ?? 0),
    lockedSupplement: row?.lockedSupplement ?? 0,
  }
}

/**
 * What the next tier would add a month: the next tier above the paid one, less the higher of the
 * paid tier's supplement and the locked part. Null at the top tier or when the tier is unknown.
 * A rise of zero or less is returned as is (the locked part already covers it).
 * @returns {{ tier: number, rise: number }|null}
 */
export function nextTierRise(terms, paidTier, lockedSupplement) {
  if (paidTier === null || paidTier === undefined) return null
  const tiers = [...terms.tiers].sort((a, b) => a.tier - b.tier)
  const next = tiers.find((t) => t.tier > paidTier)
  if (!next) return null
  const current = tiers.find((t) => t.tier === paidTier)?.supplement ?? 0
  return { tier: next.tier, rise: roundCents(next.supplement - Math.max(current, lockedSupplement || 0)) }
}

/** The values a KPI is scored on, in the shape kpiEarned takes (an explicit key for every studio). */
export function kpiValues(kpi, byLocation, locationIds) {
  const field = MEASURE_FIELD[kpi.key]
  // A studio whose stored months were all not applicable for this KPI (nobody to divide by:
  // storedMonthMeasures' `leftOut`) is left out, as a studio with no event is: its key is omitted and
  // its share goes to the other studio. Live reads never set it.
  const leftOutAt = (loc) => (byLocation?.[loc]?.leftOut || []).includes(kpi.key)
  const perStudio = {}
  for (const loc of locationIds) {
    if (leftOutAt(loc)) continue
    const v = field ? byLocation?.[loc]?.[field] : null
    perStudio[loc] = typeof v === 'number' ? v : null
  }
  if (kpi.scope === 'per_studio_half') return perStudio
  // Combined is a POOLED rate. Attendance and trial conversion: every studio's numerators over every
  // studio's denominators for the period. Churn and arrears are a quarter's mean of its monthly
  // rates: each month is pooled across studios first (so a large studio weighs more), then the
  // months are averaged. Null when any studio's counts, or any month, are unknown.
  const countKey = MEASURE_COUNTS[kpi.key]
  if (!countKey || locationIds.length === 0) return null
  const pct = (num, den) => (den > 0 ? (num / den) * 100 : null)
  if (kpi.key === 'churn' || kpi.key === 'arrears') {
    const perStudio = locationIds.map((loc) => byLocation?.[loc]?.counts?.[countKey])
    if (perStudio.some((c) => !Array.isArray(c) || c.length === 0 || c.length !== perStudio[0].length)) return null
    const rates = perStudio[0].map((_, i) => {
      let num = 0
      let den = 0
      for (const c of perStudio) {
        if (typeof c[i]?.num !== 'number' || typeof c[i]?.den !== 'number') return null
        num += c[i].num
        den += c[i].den
      }
      return pct(num, den)
    })
    if (rates.some((r) => r === null)) return null
    return Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 100) / 100
  }
  let num = 0
  let den = 0
  for (const loc of locationIds) {
    const c = byLocation?.[loc]?.counts?.[countKey]
    if (!c || typeof c.num !== 'number' || typeof c.den !== 'number') return null
    num += c.num
    den += c.den
  }
  return den > 0 ? Math.round((num / den) * 10000) / 100 : null
}

/**
 * Each KPI's figure, level and earned amount, per studio where the KPI is per studio, and the quarter's
 * total. Measured KPIs come from `byLocation`; the KPIs typed in by hand come from `entered`
 * (enteredValues in incentive-quarters.js: their values, the KPIs left out and the profit gate).
 * A left-out KPI's weight goes to the others (quarterScore). Without the gate the total is null.
 */
export function scoreKpis(terms, byLocation, locationIds, { valuesByKpi: enteredByKpi = {}, leftOut = [], profitGatePassed = null } = {}) {
  const valuesByKpi = {}
  // A measured KPI left out at every studio (storedMonthMeasures: all its months not applicable) is
  // left out of the quarter, its weight going to the others, as a quarter with no event is.
  const allLeftOut = [...leftOut, ...terms.kpis.filter((kpi) => MEASURE_FIELD[kpi.key] && locationIds.length > 0
    && locationIds.every((loc) => (byLocation?.[loc]?.leftOut || []).includes(kpi.key))).map((kpi) => kpi.key)]
  for (const kpi of terms.kpis) {
    valuesByKpi[kpi.key] = MEASURE_FIELD[kpi.key]
      ? kpiValues(kpi, byLocation, locationIds)
      : (enteredByKpi[kpi.key] ?? (kpi.scope === 'per_studio_half' ? Object.fromEntries(locationIds.map((loc) => [loc, null])) : null))
  }
  const quarter = quarterScore(terms, valuesByKpi, { profitGatePassed, leftOut: allLeftOut })
  const kpis = terms.kpis.map((kpi) => {
    const values = valuesByKpi[kpi.key]
    if (allLeftOut.includes(kpi.key)) {
      return { key: kpi.key, scope: kpi.scope, weight: kpi.weight, values: null, level: null, earned: null, left_out: true }
    }
    const { level, earned, byStudio } = quarter.byKpi[kpi.key]
    const levels = kpi.scope === 'per_studio_half'
      ? Object.fromEntries(locationIds.map((loc) => [loc, kpiLevel(kpi, values?.[loc] ?? null)]))
      : level
    return {
      key: kpi.key,
      scope: kpi.scope,
      weight: kpi.weight,
      values,
      level: levels,
      earned: roundCents(earned),
      by_studio: byStudio ? Object.fromEntries(Object.entries(byStudio).map(([k, v]) => [k, roundCents(v)])) : undefined,
      left_out: false,
    }
  })
  return { kpis, quarter_total: roundCents(quarter.total) }
}

/** The tier the live figures have reached this month (null when any studio's count is unknown). */
export function liveTier(terms, byLocation) {
  const qualifying = {}
  for (const [loc, m] of Object.entries(byLocation || {})) qualifying[loc] = m?.qualifying ?? null
  return tierReached(terms, qualifying)
}
