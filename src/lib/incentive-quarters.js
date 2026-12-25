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
import { yearBonusDue } from '@shared/incentive-pay'
import { loadPlanMeasures } from '@/lib/incentive-measures'
import { quarterEvents, eventMarginValues } from '@/lib/incentive-events'
import { latestInputs, loadInputs } from '@/lib/incentive-inputs'
import { inputKey } from '@/lib/incentive-input-keys'
import { currentVersion, loadVersions, loadMonthResults, scoreKpis, roundCents } from '@/lib/incentive-plan-view'
import { monthEndDay } from '@/lib/incentive-members'
import { quarterSpan, spanMonths } from '@/lib/incentive-periods'
import { logError } from '@/lib/log'

// INCPLAN.3 — a quarter's months inside a plan's span ('YYYY-MM-01'), the one rule (incentive-periods.js).
export { spanMonths }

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
  for (const key of planYearQuarters(plan, year)) {
    const { from, to } = quarterBounds(key)
    if (from > today) break
    out.push({ key, closed: to < today })
  }
  return out
}

/**
 * Every quarter of a calendar year that the plan's span reaches (quarterSpan), today or not: the
 * quarters its year bonus is the mean of. A plan from 1 May has Q2 to Q4; one ending 15 November, Q1 to Q4.
 */
export function planYearQuarters(plan, year) {
  return [1, 2, 3, 4].map((q) => `${year}-Q${q}`).filter((key) => quarterSpan(plan, key) !== null)
}

const valueOf = (inputs, kind, locationId, period) => inputs.get(inputKey(kind, locationId, period))?.value ?? null
const monthPeriod = (month) => month.slice(0, 7)

/**
 * The values of the KPIs typed in by hand, in the shape quarterScore takes, for one quarter.
 * `inputs` is latestInputs() of the plan's rows; `eventsData` is { eventsByLocation } from
 * quarterEvents, or null when the events could not be read (the events KPI is then unknown, never
 * left out). A per-studio KPI has an explicit key for every studio; a missing figure is null.
 * `months`: the quarter's months inside the plan's span (spanMonths; all three when not given):
 * communication passes when every one of them passed, cleanliness is their mean.
 * @returns {{ valuesByKpi: object, leftOut: string[], profitGatePassed: boolean|null }}
 */
export function enteredValues(terms, inputs, key, locationIds, eventsData, { months = quarterBounds(key).months } = {}) {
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
 * The quarter's counted events per studio, when the terms score events: { eventsByLocation }; up to
 * today in the open quarter, and only the days inside the plan's span (quarterSpan). Undefined when
 * the terms have no events KPI; null when the read failed.
 */
async function readQuarterEvents(db, plan, terms, key, today) {
  if (!(terms.kpis || []).some((k) => k.key === 'events')) return undefined
  const span = quarterSpan(plan, key)
  if (!span) return { eventsByLocation: Object.fromEntries(plan.location_ids.map((loc) => [loc, []])) }
  try {
    const to = today < span.to ? today : span.to
    const lists = await Promise.all(plan.location_ids.map((loc) => quarterEvents(db, loc, { from: span.from, to })))
    return { eventsByLocation: Object.fromEntries(plan.location_ids.map((loc, i) => [loc, lists[i]])) }
  } catch (err) {
    logError(SCOPE, 'events read failed', { err, plan_id: plan.id, quarter: key })
    return null
  }
}

/** The quarter's events as the page lists them, each with its studio; null when not read or not scored. */
const eventList = (eventsData) => (eventsData
  ? Object.entries(eventsData.eventsByLocation).flatMap(([loc, list]) => (list || []).map((e) => ({ ...e, location_id: loc })))
  : null)

/**
 * INCPLAN.3 — a quarter's counted events on the terms in force on its first day, as the page lists
 * them (with their sales: callers give them only to those who read the figures as entered). For a
 * locked quarter's read-only event costs; it never re-scores anything. Null when not read or not scored.
 */
export async function quarterEventList(db, plan, versions, key, today) {
  const terms = currentVersion(versions, quarterBounds(key).from)?.terms ?? { kpis: [] }
  return eventList(await readQuarterEvents(db, plan, terms, key, today)) ?? null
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

  const eventsData = await readQuarterEvents(db, plan, terms, key, today)
  if (eventsData === null) unknown.push('events')

  if (inputs === null) unknown.push('inputs')
  const months = spanMonths(plan, key)
  const entered = enteredValues(terms, inputs ?? new Map(), key, plan.location_ids, eventsData, { months })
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
    churn_by_month: churnByMonth(read, plan.location_ids, months),
    events: eventList(eventsData),
    unknown: [...new Set(unknown)].sort(),
  }
}

/**
 * Each studio's churn rate (%, one decimal) per month of the quarter inside the plan's span, keyed
 * 'YYYY-MM', from the measures' monthly counts (the span's months so far, in order). A month not
 * read, or with no members at its start, is null: never 0.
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

const QUARTER_RESULT_COLUMNS = 'plan_id, quarter, status, figures, total, locked_at'

/** Stored quarter results of the given plans (INCPLAN.3). Paginated; throws on a failed read. */
export async function loadQuarterResults(db, planIds) {
  const out = []
  if (planIds.length === 0) return out
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('incentive_quarter_results')
      .select(QUARTER_RESULT_COLUMNS).in('plan_id', planIds).order('id').range(from, from + 999)
    if (error) throw new Error(`incentive quarter results read failed: ${error.message || error}`)
    out.push(...(data || []))
    if ((data || []).length < 1000) break
  }
  return out
}

/** A stored KPI with the fields scoreKpis gives, by name. */
const storedKpi = (k) => ({
  key: k?.key ?? null,
  scope: k?.scope ?? null,
  weight: k?.weight ?? null,
  values: k?.values ?? null,
  level: k?.level ?? null,
  earned: k?.earned ?? null,
  ...(k?.by_studio ? { by_studio: k.by_studio } : {}),
  left_out: k?.left_out === true,
})

/**
 * A locked quarter as the page shows it, from its stored row alone: never re-scored live. Only the
 * fields a quarter lock stores (quarterLockFigures) are read, each by name, so nothing else in the
 * row's figures (a profit figure, an event's sales) ever reaches the page.
 */
function lockedQuarter(row, today) {
  const f = row.figures || {}
  const total = typeof row.total === 'number' ? row.total : (typeof row.total === 'string' && row.total !== '' ? Number(row.total) : null)
  const passed = f.profit_gate?.passed
  return {
    key: row.quarter,
    closed: quarterBounds(row.quarter).to < today,
    status: 'locked',
    locked_at: row.locked_at ?? null,
    terms_from: f.terms_from ?? null,
    kpis: Array.isArray(f.kpis) ? f.kpis.map(storedKpi) : [],
    quarter_total: Number.isFinite(total) ? roundCents(total) : null,
    profit_gate: { passed: typeof passed === 'boolean' ? passed : null },
    churn_by_month: null,
    events: null,
    unknown: [],
  }
}

/** A closed quarter whose stored results could not be read: nothing about it is known (never re-scored as a guess). */
const unreadQuarter = (key) => ({
  key, closed: true, status: null, locked_at: null, terms_from: null, kpis: [], quarter_total: null,
  profit_gate: { passed: null }, churn_by_month: null, events: null, unknown: ['results'],
})

/**
 * A quarter not locked, shown without being scored (last year's, after March): no measures read and
 * no total, but the KPIs of its terms (key and scope, no value, level unknown) and its events, so the
 * forms for its outstanding figures stay on the page.
 */
async function unscoredQuarter(db, plan, versions, key, today) {
  const version = currentVersion(versions, quarterBounds(key).from)
  const terms = version?.terms ?? { kpis: [] }
  const eventsData = await readQuarterEvents(db, plan, terms, key, today)
  return {
    key,
    closed: quarterBounds(key).to < today,
    status: 'provisional',
    locked_at: null,
    terms_from: version?.effective_from ?? null,
    kpis: (terms.kpis || []).map((k) => ({
      key: k.key, scope: k.scope, weight: k.weight, values: null, level: null, earned: null, left_out: false,
    })),
    quarter_total: null,
    profit_gate: { passed: null },
    churn_by_month: null,
    events: eventList(eventsData),
    unknown: eventsData === null ? ['events'] : [],
  }
}

/**
 * A year's quarters (leadYear's, unless `year` is given) and the KPI bonus so far: bonusSoFar over the
 * CLOSED quarters, on the terms in force today (or on the year's last day, for a past year); the year's
 * bonus once all the plan's quarters of the year have closed, on the terms in force on its last day,
 * and `year_bonus_due` once all of them are LOCKED (yearBonusDue). The plan's quarters of the year are
 * those its span reaches (planYearQuarters): four, or fewer for a plan that started or ended during
 * the year, and the bonus is their mean.
 * A locked quarter is read from its stored row and never re-scored (no measures read for it); a closed
 * quarter whose months are all locked takes its churn and arrears from them (withStoredMonths, as its
 * lock will); the rest are scored live. `quarterResults` / `monthResults` are this plan's stored rows,
 * read when not given; `quarterResults: null` means they could not be read, and then a closed quarter
 * is unknown (status null, no total), never a live guess.
 * The year before is scored too, as `previous_year`, until this year's Q1 is locked: last year's
 * quarters and its bonus stay on the page until then. From January to March (this year has no closed
 * quarter yet) last year's unlocked quarters are scored live, as in stage 2; after that last year comes
 * from its stored rows only (`storedOnly`), and a quarter not locked shows as 'provisional' with no
 * total and no read. Throws when the plan's terms or inputs cannot be
 * read, unless the caller passes them (`inputs: null` = unreadable).
 * `closedOnly` skips the open quarter (the list); `measures` is the open quarter's read, already made;
 * `previous: false` skips the year before.
 */
export async function scoreYear(db, plan, {
  today, year, versions, inputs, measures, closedOnly = false, quarterResults, monthResults, previous = true, storedOnly = false,
} = {}) {
  const allVersions = versions ?? await loadVersions(db, [plan.id])
  const latest = inputs !== undefined ? inputs : latestInputs(await loadInputs(db, [plan.id]))
  const qRows = quarterResults !== undefined ? quarterResults : await loadQuarterResults(db, [plan.id])
  const mRows = monthResults !== undefined ? monthResults : await loadMonthResults(db, [plan.id])
  const lockedRow = (key) => (qRows || []).find((r) => r.plan_id === plan.id && r.quarter === key && r.status === 'locked') ?? null
  const y = year ?? leadYear(plan, today)
  const list = planQuarters(plan, today, y).filter((q) => !closedOnly || q.closed)
  const quarters = []
  for (const q of list) {
    const row = lockedRow(q.key)
    if (row) {
      quarters.push(lockedQuarter(row, today))
      continue
    }
    if (q.closed && qRows === null) {
      quarters.push(unreadQuarter(q.key))
      continue
    }
    if (storedOnly) {
      quarters.push(await unscoredQuarter(db, plan, allVersions, q.key, today))
      continue
    }
    let read
    if (!q.closed) {
      if (measures !== undefined) read = measures
    } else {
      const stored = mRows ? storedMonthMeasures(plan, mRows, q.key) : null
      if (stored && stored.unlocked.length === 0 && spanMonths(plan, q.key).length > 0) {
        let live = null
        try {
          live = await loadPlanMeasures(db, plan, { today, quarter: q.key })
        } catch (err) {
          logError(SCOPE, 'measures read failed', { err, plan_id: plan.id, quarter: q.key })
        }
        read = live ? withStoredMonths(live, stored) : { ...withStoredMonths(null, stored), unknown: ['measures'] }
      }
    }
    const scored = await scoreQuarter(db, plan, allVersions, latest, q.key, { today, ...(read === undefined ? {} : { measures: read }) })
    quarters.push({ ...scored, status: 'provisional', locked_at: null })
  }
  const yearEnd = `${y}-12-31`
  const termsNow = currentVersion(allVersions, today < yearEnd ? today : yearEnd)?.terms
  const closed = quarters.filter((q) => q.closed)
  // The year bonus is the mean of the plan's own quarters in the year: four, or fewer for a plan that
  // started or ended during it (a plan from 1 May: Q2 to Q4, over three).
  const of = planYearQuarters(plan, y).length
  const soFar = termsNow ? bonusSoFar(termsNow, closed.map((q) => q.quarter_total), { of }) : { amount: null, quarters: closed.length, of }
  let before = null
  // Last year stays until the plan's FIRST quarter of this year is locked (planYearQuarters), not a
  // calendar Q1 the plan may not hold.
  const firstThisYear = planYearQuarters(plan, y)[0] ?? `${y}-Q1`
  if (year === undefined && previous && !lockedRow(firstThisYear) && plan.starts_on <= `${y - 1}-12-31`) {
    const prev = await scoreYear(db, plan, {
      today, year: y - 1, versions: allVersions, inputs: latest, closedOnly, quarterResults: qRows, monthResults: mRows,
      storedOnly: closed.length > 0,
    })
    before = { year: y - 1, quarters: prev.quarters, bonus_so_far: prev.bonus_so_far, year_bonus: prev.year_bonus, year_bonus_due: prev.year_bonus_due }
  }
  const allClosed = of > 0 && closed.length === of
  const yearTerms = currentVersion(allVersions, yearEnd)?.terms
  const allLocked = of > 0 && quarters.length === of && quarters.every((q) => q.status === 'locked')
  return {
    year: y,
    quarters,
    // `of`: the plan's quarters in the year, the amount's divisor ("after 1 of 3 quarters").
    bonus_so_far: { amount: roundCents(soFar.amount), quarters: soFar.quarters, of },
    year_bonus: allClosed && yearTerms ? roundCents(yearBonus(yearTerms, closed.map((q) => q.quarter_total), { of })) : null,
    year_bonus_due: allLocked && yearTerms ? roundCents(yearBonusDue(yearTerms, quarters.map((q) => q.quarter_total), { allLocked, of })) : null,
    previous_year: before,
  }
}

// INCPLAN.3 — a quarter's lock reads its member-based KPIs from the three LOCKED months, not live.

const meanOf = (values) => (values.length > 0 && values.every((v) => typeof v === 'number')
  ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100 : null)

/**
 * The member-based measures (churn and arrears: their rates and raw monthly counts) of a quarter,
 * from the plan's stored month rows (`figures.figures[studio]`, as the month lock stores them), in
 * the shape loadPlanMeasures gives them, so scoreQuarter scores what the months locked on, entered
 * counts included. Only the quarter's months inside the plan's span count. A month with no locked
 * row leaves the figure null (unknown, never zero) and is listed in `unlocked`.
 * A month the lock marked not applicable for a KPI (`notApplicable`: nobody to divide by) is dropped
 * from that KPI's mean and counts; a combined KPI's pool is marked at every studio, so the months
 * stay aligned across studios. When every month is not applicable the KPI is in the studio's
 * `leftOut`, and scoring leaves it out there (kpiValues / scoreKpis), as a studio with no event.
 * @param {{ id: string, location_ids: string[], starts_on: string, ends_on?: string|null }} plan
 * @param {Array<{ plan_id: string, month: string, status: string, figures: object }>} monthRows
 * @param {string} key 'YYYY-Qn'
 * @returns {{ byLocation: Record<string, { churnPct: number|null, arrearsPct: number|null, counts: { churn: object[]|null, arrears: object[]|null }, leftOut: string[] }>, unlocked: string[] }}
 */
export function storedMonthMeasures(plan, monthRows, key) {
  const months = spanMonths(plan, key)
  const locked = new Map((monthRows || [])
    .filter((r) => r.plan_id === plan.id && r.status === 'locked')
    .map((r) => [String(r.month).slice(0, 10), r]))
  const unlocked = months.filter((m) => !locked.has(m))
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const RATES = {
    churn: { pct: 'churnPct', num: 'cancellations', den: 'startActive' },
    arrears: { pct: 'arrearsPct', num: 'behind', den: 'active' },
  }
  const byLocation = {}
  for (const loc of plan.location_ids) {
    const figs = months.map((m) => locked.get(m)?.figures?.figures?.[loc] ?? null)
    const out = { churnPct: null, arrearsPct: null, counts: { churn: null, arrears: null }, leftOut: [] }
    for (const [kpi, f] of Object.entries(RATES)) {
      if (figs.length === 0 || figs.some((x) => x === null)) continue
      const kept = figs.filter((x) => !(x.notApplicable || []).includes(kpi))
      if (kept.length === 0) { out.leftOut.push(kpi); continue }
      out[f.pct] = meanOf(kept.map((x) => num(x[f.pct])))
      // A studio's own zero denominator in a pooled month still counts toward the pool.
      const parts = kept.map((x) => (num(x[f.num]) !== null && num(x[f.den]) !== null ? { num: x[f.num], den: x[f.den] } : null))
      out.counts[kpi] = parts.every((p) => p !== null) ? parts : null
    }
    byLocation[loc] = out
  }
  return { byLocation, unlocked }
}

/**
 * A live loadPlanMeasures read with its member-based figures replaced by the stored months'
 * (storedMonthMeasures): attendance and trial conversion stay live, and a failed live member read
 * no longer counts as unknown, since the stored months answer for it.
 */
export function withStoredMonths(live, stored) {
  const byLocation = {}
  for (const [loc, s] of Object.entries(stored.byLocation)) {
    const l = live?.byLocation?.[loc] ?? {}
    byLocation[loc] = {
      ...l,
      churnPct: s.churnPct,
      arrearsPct: s.arrearsPct,
      counts: { ...(l.counts ?? {}), churn: s.counts.churn, arrears: s.counts.arrears },
      leftOut: s.leftOut ?? [],
    }
  }
  return { ...live, byLocation, unknown: (live?.unknown ?? []).filter((u) => !String(u).startsWith('members:')) }
}

/**
 * What a quarter lock still lacks, from scoreQuarter's result: every read it reports unknown, every
 * scored KPI value that is null (per studio where the KPI is per studio), and the profit gate.
 * @returns {Array<{ kind: string, location_id: string|null, measure?: string }>}
 */
export function quarterMissing(scored, locationIds) {
  const out = []
  for (const u of scored.unknown || []) out.push({ kind: 'read', location_id: null, measure: u })
  // A value worked out elsewhere (events, cost control) is unknown when its level is null. A studio
  // with no key at all is left out there (no event held, or every month not applicable): its share
  // goes to the other, so it is not missing.
  const unknownValue = (v) => v === null
    || (typeof v === 'object' && v !== null && 'level' in v && v.level === null)
  for (const kpi of scored.kpis || []) {
    if (kpi.left_out) continue
    if (kpi.scope === 'per_studio_half') {
      for (const loc of locationIds) if (unknownValue(kpi.values?.[loc])) out.push({ kind: kpi.key, location_id: loc })
    } else if (unknownValue(kpi.values ?? null)) {
      out.push({ kind: kpi.key, location_id: null })
    }
  }
  if (scored.profit_gate?.passed === null || scored.profit_gate?.passed === undefined) out.push({ kind: 'profit_gate', location_id: null })
  if (out.length === 0 && (scored.quarter_total === null || scored.quarter_total === undefined)) out.push({ kind: 'total', location_id: null })
  return out
}

/**
 * What a quarter lock stores as `figures`: the terms it was scored on, each KPI's values, levels and
 * earnings, the total and whether the profit gate passed. Never the profit figures themselves or an
 * event's sales (a plan holder never sees them).
 */
export function quarterLockFigures(scored) {
  return {
    key: scored.key,
    terms_from: scored.terms_from,
    kpis: scored.kpis,
    quarter_total: scored.quarter_total,
    profit_gate: { passed: scored.profit_gate?.passed ?? null },
  }
}
