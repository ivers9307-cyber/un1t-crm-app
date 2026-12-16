// INCPLAN.3 — what a month lock stores for one plan: each studio's month-end figures, the monthly
// KPIs entered for it, the tier its month end reached, the tier it pays and its pay. Reads only.
//
// UNKNOWN IS NEVER ZERO. A figure the member record could not give is taken from the latest
// month_figure entered for it (and named in `entered`); one still unknown is listed in `missing`,
// with any monthly KPI the month's terms score that nobody entered, and the month cannot lock until
// `missing` is empty. A failed read throws: the snapshot never answers with a guess.
import { monthFigures } from '@/lib/incentive-measures'
import { memberCountsOn, monthEndDay } from '@/lib/incentive-members'
import { loadVersions, loadMonthResults, currentVersion, buildHistory } from '@/lib/incentive-plan-view'
import { loadInputs, latestInputs, INPUT_KINDS } from '@/lib/incentive-inputs'
import { inputKey } from '@/lib/incentive-input-keys'
import { termsDayForPeriod } from '@/lib/incentive-periods'
import { getLocationZone, dayStrIn } from '@/lib/location-time'
import { tierReached as tierFor } from '@shared/incentive-scoring'
import { monthPayDue } from '@shared/incentive-pay'

const MONTH_START = /^\d{4}-(0[1-9]|1[0-2])-01$/

/** The measures a month_figure stands in for, and the field of the snapshot's figures each fills. */
export const MONTH_FIGURE_FIELDS = { qualifying: 'qualifying', churn: 'churnPct', arrears: 'arrearsPct' }

/** The value a monthly entered KPI is scored on: a cleanliness score, a communication sign-off. */
const KPI_VALUE = { cleanliness: (v) => v?.score ?? null, communication: (v) => v?.passed ?? null }

/** The monthly entered kinds that feed a KPI (cleanliness, communication). */
const MONTHLY_KPI_KINDS = Object.entries(INPUT_KINDS)
  .filter(([kind, spec]) => spec.period === 'month' && spec.feeds === kind)
  .map(([kind]) => kind)

/** The latest month_figure entered for a studio, month ('YYYY-MM') and measure; null when none. */
function enteredFigure(latest, locationId, period, measure) {
  const v = latest.get(inputKey('month_figure', locationId, period, measure))?.value?.value
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/**
 * The month snapshot for one plan.
 * @param {import('@/lib/supabase').Db} db service-role client
 * @param {{ id: string, location_ids: string[], starts_on: string }} plan
 * @param {string} month 'YYYY-MM-01'
 * @param {{ versions?: object[], inputs?: object[]|Map<string, object>, results?: object[], zones?: Map<string, string> }} [opts]
 *   Already-read rows of this plan (any other plan's are ignored); each is read when not given.
 *   `inputs` may be the rows or latestInputs() of them. A studio missing from `zones` is read.
 */
export async function monthSnapshot(db, plan, month, { versions, inputs, results, zones } = {}) {
  if (!MONTH_START.test(String(month))) throw new TypeError(`month snapshot: not a month: ${month}`)
  const period = month.slice(0, 7)
  const end = monthEndDay(month)

  const [allVersions, allInputs, allResults] = await Promise.all([
    versions ?? loadVersions(db, [plan.id]),
    inputs ?? loadInputs(db, [plan.id]),
    results ?? loadMonthResults(db, [plan.id]),
  ])
  const planVersions = allVersions.filter((v) => v.plan_id === plan.id)
  const latest = allInputs instanceof Map ? allInputs : latestInputs(allInputs.filter((r) => r.plan_id === plan.id))
  const planResults = allResults.filter((r) => r.plan_id === plan.id)

  // Tiers and pay go by the terms in force on the month's last day (as buildHistory reads a month);
  // the monthly KPIs by the terms its quarter is scored on (termsDayForPeriod, as the inputs route judges them).
  const termsAt = (day) => currentVersion(planVersions, day)?.terms ?? null
  const terms = termsAt(end)
  if (!terms) throw new Error('month snapshot: the plan has no terms')
  const kpiTerms = termsAt(termsDayForPeriod(period)) ?? terms

  const zoneOf = new Map()
  for (const loc of plan.location_ids) zoneOf.set(loc, zones?.get(loc) ?? await getLocationZone(db, loc))

  // The tier a past month end reached: its qualifying counts, an entered figure standing in for one
  // the record could not give; null when still unknown. A failed read throws.
  const reachedAt = async (m) => {
    const qualifying = {}
    await Promise.all(plan.location_ids.map(async (loc) => {
      const c = await memberCountsOn(db, loc, monthEndDay(m), { zone: zoneOf.get(loc) })
      qualifying[loc] = c.ok && c.qualifying !== null ? c.qualifying : enteredFigure(latest, loc, m.slice(0, 7), 'qualifying')
    }))
    return tierFor(termsAt(monthEndDay(m)) ?? terms, qualifying)
  }

  const scored = new Set((kpiTerms.kpis || []).map((k) => k.key))
  const missing = []
  const figures = {}
  await Promise.all(plan.location_ids.map(async (loc) => {
    const f = await monthFigures(db, loc, month, { zone: zoneOf.get(loc) })
    const out = {
      qualifying: f.qualifying, churnPct: f.churnPct, arrearsPct: f.arrearsPct, active: f.active, behind: f.behind,
      cancellations: f.cancellations, startActive: f.startActive, entered: [],
    }
    for (const [measure, field] of Object.entries(MONTH_FIGURE_FIELDS)) {
      if (out[field] !== null) continue
      const v = enteredFigure(latest, loc, period, measure)
      if (v !== null) {
        out[field] = v
        out.entered.push(measure)
      }
    }
    figures[loc] = out
  }))
  // In the plan's studio order, so the list reads the same on every call.
  for (const loc of plan.location_ids) {
    for (const [measure, field] of Object.entries(MONTH_FIGURE_FIELDS)) {
      // Qualifying always counts (every studio has a tier threshold); churn and arrears only when scored.
      if (measure !== 'qualifying' && !scored.has(measure)) continue
      if (figures[loc][field] === null) missing.push({ kind: 'month_figure', location_id: loc, measure })
    }
  }

  const kpis = {}
  for (const kpi of kpiTerms.kpis || []) {
    if (!MONTHLY_KPI_KINDS.includes(kpi.key)) continue
    const read = (loc) => {
      const v = KPI_VALUE[kpi.key](latest.get(inputKey(kpi.key, loc, period))?.value)
      if (v === null) missing.push({ kind: kpi.key, location_id: loc })
      return v
    }
    kpis[kpi.key] = kpi.scope === 'per_studio_half'
      ? Object.fromEntries(plan.location_ids.map((loc) => [loc, read(loc)]))
      : read(null)
  }

  const reached = tierFor(terms, Object.fromEntries(plan.location_ids.map((loc) => [loc, figures[loc].qualifying])))
  // The snapshot month is buildHistory's "current" month, so its paid tier is the tier this month pays.
  const { paidTier, lockedSupplement } = await buildHistory(
    (day) => termsAt(day) ?? terms, plan, planResults, month, reached, reachedAt)

  // A debt milestone is dated by the studio day its latest entry was made, in the plan's zone (its
  // first studio's, as planToday reads it); it is due the month after.
  const planZone = zoneOf.get(plan.location_ids[0])
  const milestonesConfirmed = [...latest.values()].filter((r) => r.kind === 'debt_milestone').map((r) => {
    const at = Date.parse(r.entered_at)
    if (!Number.isFinite(at)) throw new Error(`month snapshot: milestone entry ${r.id} has no readable time`)
    return { n: Number(String(r.period).slice(1)), confirmed_on: dayStrIn(new Date(at), planZone) }
  })
  const baseRiseRow = [...latest.values()].find((r) => r.kind === 'base_rise')
  const baseRise = typeof baseRiseRow?.value?.delivered_on === 'string' ? { delivered_on: baseRiseRow.value.delivered_on } : null
  const pay = monthPayDue(terms, { month, paidTier, lockedSupplement, baseRise, milestonesConfirmed })

  return { month, figures, kpis, tierReached: reached, paidTier, lockedSupplement, pay, missing }
}
