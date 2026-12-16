// INCPLAN.3 — what a month lock stores for one plan: each studio's month-end figures, the monthly
// KPIs entered for it, the tier its month end reached, the tier it pays and its pay. Reads only.
//
// UNKNOWN IS NEVER ZERO. A raw count the member record could not give is taken from the latest
// month_figure entered for it (and named in `entered`), and churn and arrears are worked out of the
// counts exactly as monthFigures does; a count the terms need that is still unknown is listed in `missing`,
// with any monthly KPI the month's terms score that nobody entered, and the month cannot lock until
// `missing` is empty. A failed read throws: the snapshot never answers with a guess.
import { monthFigures } from '@/lib/incentive-measures'
import { monthEndDay } from '@/lib/incentive-members'
import { loadVersions, loadMonthResults, currentVersion, buildHistory, monthEndTier } from '@/lib/incentive-plan-view'
import { loadInputs, latestInputs, liveMilestoneRows, isWithdrawn, INPUT_KINDS, MONTH_FIGURE_FEEDS } from '@/lib/incentive-inputs'
import { inputKey } from '@/lib/incentive-input-keys'
import { termsDayForPeriod } from '@/lib/incentive-periods'
import { getLocationZone, dayStrIn } from '@/lib/location-time'
import { tierReached as tierFor } from '@shared/incentive-scoring'
import { monthPayDue } from '@shared/incentive-pay'

const MONTH_START = /^\d{4}-(0[1-9]|1[0-2])-01$/

/** The raw counts a month_figure stands in for, and the field of the snapshot's figures each fills. */
export const MONTH_FIGURE_FIELDS = {
  qualifying: 'qualifying', active: 'active', behind: 'behind', cancellations: 'cancellations', start_active: 'startActive',
}

// The count each rate is out of, and its numerator (figures fields).
const RATE_DENOMINATOR = { churn: { num: 'cancellations', field: 'startActive' }, arrears: { num: 'behind', field: 'active' } }

// As monthFigures works a rate out: two decimals, null with no denominator.
const pct = (num, den) => (den > 0 ? Math.round((num / den) * 10000) / 100 : null)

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
 * Every debt milestone confirmation of a plan, as monthPayDue takes them. A milestone is dated by the
 * studio day its entry was made, in the plan's zone (its first studio's, as planToday reads it); it is
 * due the month after. EVERY entry, not the latest: monthPayDue pays a milestone once, in the month
 * after its earliest confirmation, so re-ticking it later never pays it again. A withdrawal clears
 * the confirmations before it (liveMilestoneRows): only those entered after a milestone's latest
 * withdrawal count. Only milestones the terms have. Throws on an entry with no readable time.
 * @param {object[]} planInputs the plan's RAW input rows
 */
export function confirmedMilestones(planInputs, terms, planZone) {
  const maxMilestone = terms.debt?.milestones ?? 0
  return liveMilestoneRows(planInputs).map((r) => {
    const at = Date.parse(r.entered_at)
    if (!Number.isFinite(at)) throw new Error(`month snapshot: milestone entry ${r.id} has no readable time`)
    return { n: Number(String(r.period).slice(1)), confirmed_on: dayStrIn(new Date(at), planZone) }
  }).filter((e) => Number.isInteger(e.n) && e.n >= 1 && e.n <= maxMilestone)
}

/**
 * The month snapshot for one plan.
 * @param {import('@/lib/supabase').Db} db service-role client
 * @param {{ id: string, location_ids: string[], starts_on: string }} plan
 * @param {string} month 'YYYY-MM-01'
 * @param {{ versions?: object[], inputs?: object[], results?: object[], zones?: Map<string, string> }} [opts]
 *   Already-read rows of this plan (any other plan's are ignored); each is read when not given.
 *   `inputs` must be the RAW rows (loadInputs), never latestInputs(): a debt milestone is paid from
 *   its earliest confirmation, so a re-entered one is never paid twice. A studio missing from
 *   `zones` is read.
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
  if (!Array.isArray(allInputs)) throw new TypeError('month snapshot: inputs must be the raw rows')
  const planInputs = allInputs.filter((r) => r.plan_id === plan.id)
  const latest = latestInputs(planInputs)
  const planResults = allResults.filter((r) => r.plan_id === plan.id)

  // Tiers and pay go by the terms in force on the month's last day (as buildHistory reads a month);
  // the monthly KPIs by the terms its quarter is scored on (termsDayForPeriod, as the inputs route judges them).
  const termsAt = (day) => currentVersion(planVersions, day)?.terms ?? null
  const terms = termsAt(end)
  if (!terms) throw new Error('month snapshot: the plan has no terms')
  const kpiTerms = termsAt(termsDayForPeriod(period)) ?? terms

  const zoneOf = new Map()
  for (const loc of plan.location_ids) zoneOf.set(loc, zones?.get(loc) ?? await getLocationZone(db, loc))

  // A past month end's tier: the one reader the plan page uses too (an entered qualifying count stands
  // in for one the record could not give), here throwing on a failed read.
  const reachedAt = monthEndTier(db, plan, (day) => termsAt(day) ?? terms, zoneOf, latest, { onError: 'throw' })

  const scored = new Set((kpiTerms.kpis || []).map((k) => k.key))
  const missing = []
  const figures = {}
  await Promise.all(plan.location_ids.map(async (loc) => {
    const f = await monthFigures(db, loc, month, { zone: zoneOf.get(loc) })
    const out = {
      qualifying: f.qualifying, churnPct: f.churnPct, arrearsPct: f.arrearsPct, active: f.active, behind: f.behind,
      cancellations: f.cancellations, startActive: f.startActive, entered: [], notApplicable: [],
    }
    for (const [measure, field] of Object.entries(MONTH_FIGURE_FIELDS)) {
      if (out[field] !== null) continue
      const v = enteredFigure(latest, loc, period, measure)
      if (v !== null) {
        out[field] = v
        out.entered.push(measure)
      }
    }
    // Rates from the counts, entered ones included, as monthFigures works them out.
    if (out.entered.length > 0) {
      out.churnPct = out.cancellations !== null && out.startActive !== null ? pct(out.cancellations, out.startActive) : null
      out.arrearsPct = out.behind !== null && out.active !== null ? pct(out.behind, out.active) : null
    }
    figures[loc] = out
  }))
  // In the plan's studio order, so the list reads the same on every call.
  for (const loc of plan.location_ids) {
    const f = figures[loc]
    for (const [measure, field] of Object.entries(MONTH_FIGURE_FIELDS)) {
      // Qualifying always counts (every studio has a tier threshold); the others only for the KPI they make up.
      const needs = MONTH_FIGURE_FEEDS[measure]
      if (needs && !scored.has(needs)) continue
      if (f[field] === null) missing.push({ kind: 'month_figure', location_id: loc, measure })
    }
  }
  // Every count known and nobody to divide by (no members at the month's start, or none active at its
  // end) is a known fact, not a missing figure: the rate stays null, marked `notApplicable`, and never
  // blocks the lock. A per-studio KPI goes by the studio's own count; a combined one by the pooled count
  // (n/a only when every studio's is known and they add up to 0).
  for (const kpi of kpiTerms.kpis || []) {
    const den = RATE_DENOMINATOR[kpi.key]
    if (!den) continue
    const known = (loc) => figures[loc][den.num] !== null && figures[loc][den.field] !== null
    const zeroAt = kpi.scope === 'per_studio_half'
      ? plan.location_ids.filter((loc) => known(loc) && figures[loc][den.field] === 0)
      : (plan.location_ids.every(known) && plan.location_ids.reduce((sum, loc) => sum + figures[loc][den.field], 0) === 0
        ? plan.location_ids : [])
    for (const loc of zeroAt) figures[loc].notApplicable.push(kpi.key)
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

  const milestonesConfirmed = confirmedMilestones(planInputs, terms, zoneOf.get(plan.location_ids[0]))
  const baseRiseRow = [...latest.values()].find((r) => r.kind === 'base_rise')
  // A withdrawn rise (the latest row, { withdrawn: true }) is not delivered.
  const baseRise = !isWithdrawn(baseRiseRow) && typeof baseRiseRow?.value?.delivered_on === 'string'
    ? { delivered_on: baseRiseRow.value.delivered_on } : null
  const pay = monthPayDue(terms, { month, paidTier, lockedSupplement, baseRise, milestonesConfirmed })

  return { month, figures, kpis, tierReached: reached, paidTier, lockedSupplement, pay, missing }
}
