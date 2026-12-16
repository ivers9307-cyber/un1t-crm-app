// INCPLAN.2 — a plan's quarters scored: the measured figures (incentive-measures.js), the figures typed
// in (incentive-inputs.js) and the event margins (incentive-events.js), put through the shared rules
// (shared/incentive-scoring.js). Reads only.
//
// UNKNOWN IS NEVER ZERO. A KPI with nothing to measure in a quarter (no studio held an event) is left
// out and the others scaled up (quarterScore's leftOut); a figure not yet entered, or one that could
// not be read, is null, and so is the quarter's total. A quarter is scored on the terms in force on
// its first day. The profit gate not entered leaves the total null; entered and missed, it is 0.
import {
  communicationQuarter, meanOrNull, costControlLevel, bonusSoFar, yearBonus,
} from '@shared/incentive-scoring'
import { loadPlanMeasures } from '@/lib/incentive-measures'
import { quarterEvents, eventMarginValues } from '@/lib/incentive-events'
import { latestInputs, loadInputs } from '@/lib/incentive-inputs'
import { inputKey } from '@/lib/incentive-input-keys'
import { currentVersion, loadVersions, scoreKpis, roundCents } from '@/lib/incentive-plan-view'
import { monthEndDay } from '@/lib/incentive-members'
import { logError } from '@/lib/log'

const SCOPE = 'incentive-quarters'
const pad = (n) => String(n).padStart(2, '0')

/** The calendar quarter a day ('YYYY-MM-DD') falls in, as 'YYYY-Qn'. */
export function quarterKey(day) {
  return `${String(day).slice(0, 4)}-Q${Math.floor((Number(String(day).slice(5, 7)) - 1) / 3) + 1}`
}

/** A quarter's first and last day and its three months ('YYYY-MM-01'). */
export function quarterBounds(key) {
  const m = /^(\d{4})-Q([1-4])$/.exec(String(key))
  if (!m) throw new TypeError(`incentive quarters: not a quarter: ${key}`)
  const first = (Number(m[2]) - 1) * 3 + 1
  const months = [0, 1, 2].map((i) => `${m[1]}-${pad(first + i)}-01`)
  return { from: months[0], to: monthEndDay(months[2]), months }
}

/**
 * The quarters of a calendar year (today's, unless `year` is given) that overlap the plan's span, up
 * to today's (never one after the plan's last day). A quarter is closed once its last day is before today (the studio's own day).
 * @returns {Array<{ key: string, closed: boolean }>}
 */
export function planQuarters(plan, today, year = Number(String(today).slice(0, 4))) {
  const out = []
  for (let q = 1; q <= 4; q++) {
    const key = `${year}-Q${q}`
    const { from, to } = quarterBounds(key)
    if (from > today) break
    if (to < plan.starts_on) continue
    if (plan.ends_on && from > plan.ends_on) continue
    out.push({ key, closed: to < today })
  }
  return out
}

const valueOf = (inputs, kind, locationId, period) => inputs.get(inputKey(kind, locationId, period))?.value ?? null
const monthPeriod = (month) => month.slice(0, 7)

/**
 * The values of the KPIs typed in by hand, in the shape quarterScore takes, for one quarter.
 * `inputs` is latestInputs() of the plan's rows; `eventsData` is { eventsByLocation } from
 * quarterEvents, or null when the events could not be read (the events KPI is then unknown, never
 * left out). A per-studio KPI has an explicit key for every studio; a missing figure is null.
 * @returns {{ valuesByKpi: object, leftOut: string[], profitGatePassed: boolean|null }}
 */
export function enteredValues(terms, inputs, key, locationIds, eventsData) {
  const { months } = quarterBounds(key)
  const valuesByKpi = {}
  const leftOut = []
  const perStudio = (kpi, fn) => (kpi.scope === 'per_studio_half'
    ? Object.fromEntries(locationIds.map((loc) => [loc, fn(loc)]))
    : fn(null))

  for (const kpi of terms.kpis || []) {
    switch (kpi.key) {
      case 'coaching':
        valuesByKpi.coaching = perStudio(kpi, (loc) => {
          const v = valueOf(inputs, 'coaching', loc, key)
          return typeof v?.passed === 'boolean' ? v.passed : null
        })
        break
      case 'communication':
        valuesByKpi.communication = perStudio(kpi, (loc) => communicationQuarter(months.map((m) => {
          const v = valueOf(inputs, 'communication', loc, monthPeriod(m))
          return typeof v?.passed === 'boolean' ? v.passed : null
        })))
        break
      case 'cleanliness':
        // A combined cleanliness score is entered with no studio (the inputs route's studio rule), so
        // the studio-less months are the mean over the studios the plan covers.
        valuesByKpi.cleanliness = perStudio(kpi, (loc) => meanOrNull(months.map((m) => {
          const v = valueOf(inputs, 'cleanliness', loc, monthPeriod(m))
          return typeof v?.score === 'number' ? v.score : null
        })))
        break
      case 'cost_control':
        valuesByKpi.cost_control = perStudio(kpi, (loc) => costControlLevel(kpi, valueOf(inputs, 'cost_control', loc, key)))
        break
      case 'events': {
        if (!eventsData) {
          valuesByKpi.events = perStudio(kpi, () => null)
          break
        }
        const costByEvent = new Map()
        for (const row of inputs.values()) {
          if (row.kind === 'event_cost' && typeof row.value?.cost === 'number') costByEvent.set(String(row.period).slice(6), row.value.cost)
        }
        const value = eventMarginValues(kpi, eventsData.eventsByLocation, costByEvent, kpi.scope)
        if (value === undefined || (value && typeof value === 'object' && !('level' in value) && Object.keys(value).length === 0)) {
          leftOut.push('events')
        } else {
          valuesByKpi.events = value
        }
        break
      }
      default:
        break
    }
  }
  const gate = valueOf(inputs, 'profit_gate', null, key)
  const profitGatePassed = typeof gate?.minimum === 'number' && typeof gate?.result === 'number'
    ? gate.result >= gate.minimum
    : null
  return { valuesByKpi, leftOut, profitGatePassed }
}

/**
 * One quarter scored. Terms: those in force on the quarter's first day. Measured figures from
 * loadPlanMeasures (pinned to the quarter once it has closed; `measures` passes a read already made,
 * null for one that failed); entered figures from enteredValues. `inputs` null means they could not
 * be read: every entered figure and the gate are then unknown.
 */
export async function scoreQuarter(db, plan, versions, inputs, key, { today, measures } = {}) {
  const bounds = quarterBounds(key)
  const closed = bounds.to < today
  const version = currentVersion(versions, bounds.from)
  if (!version) throw new Error('incentive plan has no terms')
  const terms = version.terms
  const unknown = []

  let read = measures
  if (read === undefined) {
    try {
      read = await loadPlanMeasures(db, plan, closed ? { today, quarter: key } : { today })
    } catch (err) {
      logError(SCOPE, 'measures read failed', { err, plan_id: plan.id, quarter: key })
      read = null
    }
  }
  if (read === null) unknown.push('measures')
  else unknown.push(...(read.unknown || []))

  let eventsData = null
  if ((terms.kpis || []).some((k) => k.key === 'events')) {
    try {
      // Events of the quarter that have happened: up to today in the open quarter.
      const to = closed ? bounds.to : (today < bounds.to ? today : bounds.to)
      const lists = await Promise.all(plan.location_ids.map((loc) => quarterEvents(db, loc, { from: bounds.from, to })))
      eventsData = { eventsByLocation: Object.fromEntries(plan.location_ids.map((loc, i) => [loc, lists[i]])) }
    } catch (err) {
      logError(SCOPE, 'events read failed', { err, plan_id: plan.id, quarter: key })
      unknown.push('events')
    }
  }

  if (inputs === null) unknown.push('inputs')
  const entered = enteredValues(terms, inputs ?? new Map(), key, plan.location_ids, eventsData)
  const scored = scoreKpis(terms, read?.byLocation ?? {}, plan.location_ids, entered)
  return {
    key,
    closed,
    terms_from: version.effective_from,
    kpis: scored.kpis,
    quarter_total: scored.quarter_total,
    profit_gate: { passed: entered.profitGatePassed },
    // For the entry panel (INCPLAN.2): each studio's churn per month, shown beside the communication
    // sign-off, and the quarter's counted events with their sales (null when not read or not scored).
    churn_by_month: churnByMonth(read, plan.location_ids, bounds.months),
    events: eventsData
      ? Object.entries(eventsData.eventsByLocation).flatMap(([loc, list]) => (list || []).map((e) => ({ ...e, location_id: loc })))
      : null,
    unknown: [...new Set(unknown)].sort(),
  }
}

/**
 * Each studio's churn rate (%, one decimal) per month of the quarter, keyed 'YYYY-MM', from the
 * measures' monthly counts (the months so far, in order). A month not read, or with no members at
 * its start, is null: never 0.
 */
function churnByMonth(read, locationIds, months) {
  return Object.fromEntries(locationIds.map((loc) => {
    const counts = read?.byLocation?.[loc]?.counts?.churn
    return [loc, Object.fromEntries(months.map((m, i) => {
      const c = Array.isArray(counts) ? counts[i] : null
      const pct = c && typeof c.num === 'number' && typeof c.den === 'number' && c.den > 0 ? Math.round((c.num / c.den) * 1000) / 10 : null
      return [monthPeriod(m), pct]
    }))]
  }))
}

/**
 * The year a plan's page leads with: the year its last day fell in, for a plan that ended in an
 * earlier year; else today's year.
 */
export function leadYear(plan, today) {
  const todayYear = Number(String(today).slice(0, 4))
  if (plan.ends_on && plan.ends_on < today) return Math.min(todayYear, Number(String(plan.ends_on).slice(0, 4)))
  return todayYear
}

/**
 * A year's quarters (leadYear's, unless `year` is given) and the KPI bonus so far: bonusSoFar over the
 * CLOSED quarters, on the terms in force today (or on the year's last day, for a past year); the year's
 * bonus once all four have closed, on the terms in force on its last day. A year's last quarter closes
 * only in the next year, so while the lead year has no closed quarter yet (January to March) the year
 * before is scored too, as `previous_year`, with its year's bonus: the quarters do not vanish just when
 * the year's bonus is worked out. Throws when the plan's terms or inputs cannot be read, unless the
 * caller passes them (`inputs: null` = unreadable).
 * `closedOnly` skips the open quarter (the list); `measures` is the open quarter's read, already made.
 */
export async function scoreYear(db, plan, { today, year, versions, inputs, measures, closedOnly = false } = {}) {
  const allVersions = versions ?? await loadVersions(db, [plan.id])
  const latest = inputs !== undefined ? inputs : latestInputs(await loadInputs(db, [plan.id]))
  const y = year ?? leadYear(plan, today)
  const list = planQuarters(plan, today, y).filter((q) => !closedOnly || q.closed)
  const quarters = []
  for (const q of list) {
    quarters.push(await scoreQuarter(db, plan, allVersions, latest, q.key, {
      today, ...(q.closed || measures === undefined ? {} : { measures }),
    }))
  }
  const yearEnd = `${y}-12-31`
  const termsNow = currentVersion(allVersions, today < yearEnd ? today : yearEnd)?.terms
  const closed = quarters.filter((q) => q.closed)
  const soFar = termsNow ? bonusSoFar(termsNow, closed.map((q) => q.quarter_total)) : { amount: null, quarters: closed.length }
  let previous = null
  if (year === undefined && closed.length === 0 && plan.starts_on <= `${y - 1}-12-31`) {
    const before = await scoreYear(db, plan, { today, year: y - 1, versions: allVersions, inputs: latest, closedOnly })
    previous = { year: y - 1, quarters: before.quarters, bonus_so_far: before.bonus_so_far, year_bonus: before.year_bonus }
  }
  const allClosed = closed.length === 4
  const yearTerms = currentVersion(allVersions, yearEnd)?.terms
  return {
    year: y,
    quarters,
    bonus_so_far: { amount: roundCents(soFar.amount), quarters: soFar.quarters },
    year_bonus: allClosed && yearTerms ? roundCents(yearBonus(yearTerms, closed.map((q) => q.quarter_total))) : null,
    previous_year: previous,
  }
}
