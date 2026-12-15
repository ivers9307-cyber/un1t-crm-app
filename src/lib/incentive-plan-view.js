// INCPLAN.1 — what a plan shows: the terms in force, the tier being paid, the pay and each KPI's
// level. Reads only; the scoring itself is shared/incentive-scoring.js. Unknown is never zero: a
// figure that could not be read is null, and a KPI with no figure earns null, not nothing.
import { kpiLevel, kpiEarned, quarterScore, tierReached, tierHistory } from '@shared/incentive-scoring'
import { getLocationZone, todayStrIn } from '@/lib/location-time'
import { logError } from '@/lib/log'

const VERSION_COLUMNS = 'id, plan_id, effective_from, terms, created_by, created_at'
const RESULT_COLUMNS = 'plan_id, month, status, tier'

// The KPIs the measures module reads from the platform; the rest are entered by hand (stage 2).
export const MEASURE_FIELD = {
  churn: 'churnPct',
  arrears: 'arrearsPct',
  attendance: 'attendancePct',
  trial_conversion: 'trialPct',
}

/** Whole cents: scoring returns floats and money leaves the server rounded. */
export const roundCents = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 100) / 100 : null)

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

/**
 * The tier history for a plan: stored month ends, plus (optionally) the current month's live tier.
 * @param {object} terms
 * @param {Array<{ month: string, status: string, tier: number|null }>} results this plan's rows
 * @param {string} currentMonth 'YYYY-MM-01'
 * @param {number|null|undefined} liveReached current month's tier from live figures (null unknown)
 */
export function historyFor(terms, results, currentMonth, liveReached) {
  const months = (results || [])
    .filter((r) => r.status === 'locked' && r.month < currentMonth)
    .map((r) => ({ month: r.month, reached: r.tier ?? null }))
  months.push({ month: currentMonth, reached: liveReached ?? null })
  return tierHistory(terms, months)
}

/** The tier being paid in `currentMonth` and the locked supplement, from that history. */
export function paidFor(history, currentMonth) {
  const row = history.find((h) => String(h.month).slice(0, 7) === String(currentMonth).slice(0, 7))
  return { paidTier: row?.paidTier ?? 0, lockedSupplement: row?.lockedSupplement ?? 0 }
}

/**
 * The month's pay: base, plus the tier's supplement. A locked part sits inside the supplement of
 * the tier it came from (never added on top) and stays when the tier later drops, so the higher of
 * the two counts. Whole cents.
 */
export function provisionalPay(terms, paidTier, lockedSupplement) {
  const supplement = terms.tiers.find((t) => t.tier === paidTier)?.supplement ?? 0
  return {
    base: roundCents(terms.base),
    supplement: roundCents(Math.max(supplement, lockedSupplement || 0)),
    total: roundCents(terms.base + Math.max(supplement, lockedSupplement || 0)),
  }
}

/** The values a KPI is scored on, in the shape kpiEarned takes (an explicit key for every studio). */
export function kpiValues(kpi, byLocation, locationIds) {
  const field = MEASURE_FIELD[kpi.key]
  const perStudio = {}
  for (const loc of locationIds) {
    const v = field ? byLocation?.[loc]?.[field] : null
    perStudio[loc] = typeof v === 'number' ? v : null
  }
  if (kpi.scope === 'per_studio_half') return perStudio
  const values = Object.values(perStudio)
  if (values.length === 0 || values.some((v) => v === null)) return null
  return values.reduce((a, b) => a + b, 0) / values.length
}

/** Each KPI's figure, level and earned amount, per studio where the KPI is per studio. */
export function scoreKpis(terms, byLocation, locationIds) {
  const valuesByKpi = {}
  const kpis = terms.kpis.map((kpi) => {
    const values = kpiValues(kpi, byLocation, locationIds)
    valuesByKpi[kpi.key] = values
    const { level, earned, byStudio } = kpiEarned(kpi, values, terms.kpi_max)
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
    }
  })
  // The profit gate is not tracked yet, so no quarter total: null, never a zero.
  const quarter = quarterScore(terms, valuesByKpi, {})
  return { kpis, quarter_total: roundCents(quarter.total) }
}

/** The tier the live figures have reached this month (null when any studio's count is unknown). */
export function liveTier(terms, byLocation) {
  const qualifying = {}
  for (const [loc, m] of Object.entries(byLocation || {})) qualifying[loc] = m?.qualifying ?? null
  return tierReached(terms, qualifying)
}
