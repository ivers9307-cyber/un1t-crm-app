// INCPLAN.1 — what the plan routes and the plan pages both show: one plan with its live scoring, and
// the list rows. One place, so the page and the API give one answer. Access is the caller's job
// (canSeePlan / visiblePlansQuery) before these are called.
import { debtMilestones } from '@shared/incentive-scoring'
import { monthPayDue } from '@shared/incentive-pay'
import { loadPlanMeasures } from '@/lib/incentive-measures'
import { monthEndDay } from '@/lib/incentive-members'
import { confirmedMilestones } from '@/lib/incentive-month-snapshot'
import {
  currentVersion, loadVersions, loadMonthResults, buildHistory, provisionalPay, baseFor, nextTierRise, planToday, planZones, monthEndTier,
  liveTier, roundCents,
} from '@/lib/incentive-plan-view'
import { planState, canReadFullInputs } from '@/lib/incentive-access'
import { loadInputs, latestInputs, redactInputsForViewer, isWithdrawn, deliveredRise } from '@/lib/incentive-inputs'
import { scoreYear, scoreQuarter, quarterKey, loadQuarterResults, quarterEventList } from '@/lib/incentive-quarters'
import { logError } from '@/lib/log'
import { nextMonth } from '@/lib/incentive-periods'

const byPeriod = (a, b) => `${a.kind}|${a.period}|${a.location_id ?? ''}`.localeCompare(`${b.kind}|${b.period}|${b.location_id ?? ''}`)

/**
 * The latest base rise entered ({ delivered_on }), or null: not delivered, withdrawn (the latest row is
 * { withdrawn: true }), or not read (`latest` null).
 */
function baseRiseFrom(latest) {
  return latest ? deliveredRise(latest) : null
}

/**
 * The month's pay with the base rise from the entered figures. Entered figures that could not be read
 * (`latest` null) leave the base and the total unknown when the terms have a base rise: not knowing
 * whether it was delivered is not knowing the base, never the old base.
 */
function payFor(terms, paidTier, lockedSupplement, month, latest) {
  const pay = provisionalPay(terms, paidTier, lockedSupplement, { base: baseFor(terms, month, baseRiseFrom(latest)) })
  return latest === null && terms.base_rise ? { ...pay, base: null, total: null } : pay
}

/** The debt milestones from the entered figures, or null when the terms have no debt. */
function debtFrom(terms, latest) {
  if (!terms.debt) return null
  if (latest === null) return { opening: null, balances: [], reached: [], confirmed: [], earned: null, unreadable: true }
  const rows = [...latest.values()]
  const openingRow = rows.find((r) => r.kind === 'debt_opening')
  const opening = typeof openingRow?.value?.amount === 'number' ? openingRow.value.amount : null
  const balances = rows.filter((r) => r.kind === 'debt_balance' && typeof r.value?.amount === 'number')
    .map((r) => ({ day: r.period, amount: r.value.amount }))
    .sort((a, b) => a.day.localeCompare(b.day))
  // A milestone whose latest entry is a withdrawal is not confirmed.
  const confirmed = rows.filter((r) => r.kind === 'debt_milestone' && !isWithdrawn(r))
    .map((r) => Number(String(r.period).slice(1)))
    .sort((a, b) => a - b)
  const m = debtMilestones(terms, { opening, balances: balances.map((b) => b.amount), confirmed })
  return { opening, balances, ...m, earned: roundCents(m.earned), unreadable: false }
}

const firstOf = (day) => `${String(day).slice(0, 7)}-01`

/** A locked month's stored pay, field by field: `{ lines: [{ kind, label, amount }], total }`. */
function storedPay(pay) {
  if (!pay || typeof pay !== 'object') return null
  const num = (n) => (typeof n === 'number' && Number.isFinite(n) ? n : null)
  return {
    lines: Array.isArray(pay.lines)
      ? pay.lines.map((l) => ({ kind: l?.kind ?? null, label: l?.label ?? null, amount: num(l?.amount) }))
      : [],
    total: num(pay.total),
  }
}

/**
 * What a month pays (monthPayDue) on the terms in force on its last day: its base (with a base rise
 * delivered before it), its paid tier's supplement and the debt milestones due in it. Null (unknown,
 * never 0) when the entered figures it needs could not be read: the base rise when those terms have
 * one, the milestones' dates when they have debt.
 * @param {{ rawInputs: object[]|null, latest: Map|null, zone: string|undefined, termsAt: Function }} ctx
 */
function monthPay(month, paidTier, lockedSupplement, { rawInputs, latest, zone, termsAt, onError }) {
  const t = termsAt(monthEndDay(month))
  if (latest === null && (t.base_rise || t.debt)) return null
  let milestonesConfirmed = []
  if (t.debt && rawInputs !== null) {
    try {
      if (rawInputs.some((r) => r.kind === 'debt_milestone') && !zone) throw new Error('plan zone not read')
      milestonesConfirmed = confirmedMilestones(rawInputs, t, zone)
    } catch (err) {
      onError(err)
      return null
    }
  }
  return monthPayDue(t, { month, paidTier, lockedSupplement, baseRise: latest === null ? null : baseRiseFrom(latest), milestonesConfirmed })
}

/**
 * This month's pay as the plan page and the plans list both show it: monthPayDue's lines (a debt
 * milestone due this month included) with the base and tier lines as fields. When monthPay is unknown
 * the base is still said where it is known, and the supplement, total and lines are null.
 * @returns {{ base: number|null, supplement: number|null, total: number|null, lines: object[]|null }}
 */
function payNow(month, paidTier, lockedSupplement, payCtx) {
  const due = monthPay(month, paidTier, lockedSupplement, payCtx)
  if (!due) return { ...payFor(payCtx.termsAt(monthEndDay(month)), paidTier, lockedSupplement, month, payCtx.latest), total: null, lines: null }
  const lineOf = (kind) => due.lines.find((l) => l.kind === kind)?.amount ?? null
  return { base: lineOf('base'), supplement: lineOf('tier'), total: due.total, lines: due.lines }
}

/** The tier a locked month was paid at, as its lock stored it (figures.paidTier); null when not stored. */
const storedPaidTier = (row) => (typeof row?.figures?.paidTier === 'number' ? row.figures.paidTier : null)

/**
 * Pay due month by month from `fromYear` (the year before while the page still shows it, else the
 * year the page leads with) up to the current month and inside the plan's span. Each month has
 * `tier` (reached at its end) and `paid_tier` (the tier its pay is for). A locked month is its stored row as it was locked (tier reached and pay), never worked
 * out again; any other month is provisional: the tier its month end reached (the live tier so far for
 * the current month) and what its paid tier pays (monthPay). A paid tier that depends on an unknown
 * earlier month end is unknown, and so is a pay whose figures could not be read (`pay: null`), never 0.
 * The current month's pay is `currentPay`, the same figure as the page's `pay`.
 */
function payDueMonths({ plan, fromYear, year, currentMonth, currentPay, currentPaidTier, results, history, reached, liveReached, payCtx }) {
  const stored = new Map((results || []).filter((r) => r.status === 'locked').map((r) => [String(r.month).slice(0, 10), r]))
  const yearFirst = `${fromYear ?? year}-01-01`
  const start = firstOf(plan.starts_on) > yearFirst ? firstOf(plan.starts_on) : yearFirst
  let last = currentMonth < `${year}-12-01` ? currentMonth : `${year}-12-01`
  if (plan.ends_on && firstOf(plan.ends_on) < last) last = firstOf(plan.ends_on)
  // Past month ends in order, to tell whether an unknown one comes before a month.
  const pastOrder = Object.keys(reached).sort()
  const out = []
  for (let m = start; m <= last; m = nextMonth(m)) {
    const row = stored.get(m)
    if (row) {
      out.push({ month: m, status: 'locked', tier: row.tier ?? null, paid_tier: storedPaidTier(row), pay: storedPay(row.pay) })
      continue
    }
    if (m === currentMonth) {
      out.push({ month: m, status: 'provisional', tier: liveReached ?? null, paid_tier: currentPaidTier ?? null, pay: currentPay })
      continue
    }
    const h = (history || []).find((e) => String(e.month).slice(0, 7) === m.slice(0, 7))
    const unknownBefore = pastOrder.some((p) => p < m && reached[p] === null)
    const paidTier = unknownBefore || !h ? null : h.paidTier
    out.push({ month: m, status: 'provisional', tier: reached[m] ?? null, paid_tier: paidTier ?? null, pay: monthPay(m, paidTier, h?.lockedSupplement ?? 0, payCtx) })
  }
  return out
}

/**
 * One plan with its terms, history, pay, quarters and KPI levels. Throws only on a failed read of the
 * plan's own rows (terms, results, person). `user` decides how much of the entered figures it gets
 * (canReadFullInputs); without one it gets the holder's redacted view.
 * Entered figures that could not be read are said so (`inputs_unreadable`), never read as "none":
 * the base rise, and so the base and the pay, are then unknown when the terms have a base rise.
 */
export async function loadPlanDetail(db, plan, { user = null } = {}) {
  const [versions, results, person] = await Promise.all([
    loadVersions(db, [plan.id]),
    loadMonthResults(db, [plan.id]),
    db.from('profiles').select('id, full_name').eq('id', plan.profile_id).maybeSingle(),
  ])
  if (person.error) throw new Error(`profile read failed: ${person.error.message || person.error}`)
  const today = await planToday(db, plan)
  const version = currentVersion(versions, today)
  if (!version) throw new Error('incentive plan has no terms')

  // A failed read of the figures is "not tracked", never a zero: the page still answers.
  let measures = null
  try {
    measures = await loadPlanMeasures(db, plan, { today })
  } catch (err) {
    logError('incentive-plans', 'measures read failed', { err, plan_id: plan.id })
  }
  let rawInputs = null
  try {
    rawInputs = await loadInputs(db, [plan.id])
  } catch (err) {
    logError('incentive-plans', 'inputs read failed', { err, plan_id: plan.id })
  }
  const latest = rawInputs === null ? null : latestInputs(rawInputs)
  const inputsUnreadable = latest === null
  // Stored quarters that could not be read leave every closed quarter unknown (scoreYear), never re-scored.
  let quarterResults = null
  try {
    quarterResults = await loadQuarterResults(db, [plan.id])
  } catch (err) {
    logError('incentive-plans', 'quarter results read failed', { err, plan_id: plan.id })
  }

  const byLocation = measures?.byLocation ?? {}
  const month = measures?.month ?? `${today.slice(0, 7)}-01`
  const terms = version.terms
  // Every month from the plan's start: a stored result's tier, else the month end's live tier (with an
  // entered qualifying count standing in for one the record could not give, as the month snapshot reads
  // it); an unknown count is an unknown tier (never 0), and an unknown paid tier shows no pay beyond the base.
  const zones = await planZones(db, plan)
  const termsAt = (day) => currentVersion(versions, day)?.terms ?? terms
  const liveReached = measures ? liveTier(terms, byLocation) : null
  const { history, paidTier, lockedSupplement, reached } = await buildHistory(
    termsAt, plan, results, month, liveReached,
    monthEndTier(db, plan, termsAt, zones, latest, { onError: 'null' }))

  const year = await scoreYear(db, plan, { today, versions, inputs: latest, measures, quarterResults, monthResults: results })
  // The quarter the page leads with: the open one; for a plan that has ended, its last (scoreYear
  // leads with the year it ended in, so never a quarter after its last day). Only a plan that has not
  // started yet has no quarter: it shows today's quarter on the live figures, with no quarter listed.
  const current = year.quarters.find((q) => !q.closed)
    ?? year.quarters[year.quarters.length - 1]
    ?? (plan.starts_on > today ? await scoreQuarter(db, plan, versions, latest, quarterKey(today), { today, measures }) : null)

  const baseRise = baseRiseFrom(latest)
  // One figure for this month's pay: the page's `pay` and the pay due list's current month are the same
  // monthPayDue result (a milestone due this month is in both). `base` and `supplement` are its lines.
  const payCtx = {
    rawInputs, latest, zone: zones.get(plan.location_ids[0]), termsAt,
    onError: (err) => logError('incentive-plans', 'milestone dates read failed', { err, plan_id: plan.id }),
  }
  const pay = payNow(month, paidTier, lockedSupplement, payCtx)
  const currentPay = pay.lines ? { lines: pay.lines, total: pay.total } : null
  const months = payDueMonths({
    plan, fromYear: year.previous_year?.year ?? year.year, year: year.year, currentMonth: month, currentPay, currentPaidTier: paidTier,
    results, history, reached, liveReached, payCtx,
  })
  // The year's KPI bonus, due once all four of its quarters are locked: this year's, else last year's.
  const yearBonusDue = year.year_bonus_due !== null && year.year_bonus_due !== undefined
    ? { year: year.year, amount: year.year_bonus_due }
    : (year.previous_year?.year_bonus_due ?? null) !== null
      ? { year: year.previous_year.year, amount: year.previous_year.year_bonus_due }
      : null

  // The holder reads no event sales (business takings): only those who read the figures as entered do.
  const full = canReadFullInputs(user, plan)
  // A locked quarter is read from its stored row, with no events; those who read the figures as entered
  // get its counted events too, so the entry panel can show their costs read-only. A failed read stays null.
  const withLockedEvents = async (quarters) => (full
    ? Promise.all(quarters.map(async (q) => (q.status === 'locked' && (q.kpis || []).some((k) => k.key === 'events')
      ? { ...q, events: await quarterEventList(db, plan, versions, q.key, today) }
      : q)))
    : quarters)
  year.quarters = await withLockedEvents(year.quarters)
  if (year.previous_year) year.previous_year = { ...year.previous_year, quarters: await withLockedEvents(year.previous_year.quarters) }
  const forViewer = (quarters) => (full ? quarters : quarters.map(({ events: _sales, ...q }) => q))
  const inputRows = latest === null ? null : redactInputsForViewer(
    [...latest.values()]
      .map(({ kind, location_id, period, value, reason, entered_by, entered_at }) => ({ kind, location_id, period, value, reason, entered_by, entered_at }))
      .sort(byPeriod),
    { full })

  return {
    plan,
    // 'active', 'ending' or 'ended' on the plan's studio day: an ended plan shows no pay for today.
    state: planState(plan, today),
    person: { id: plan.profile_id, name: person.data?.full_name ?? null },
    version: { id: version.id, effective_from: version.effective_from, terms },
    versions: versions
      .map((v) => ({ id: v.id, effective_from: v.effective_from, created_at: v.created_at }))
      .sort((a, b) => String(a.effective_from).localeCompare(String(b.effective_from))),
    measures: measures
      ? { month: measures.month, quarter: measures.quarter, byLocation: measures.byLocation, unknown: measures.unknown }
      : { month, quarter: null, byLocation: {}, unknown: ['measures'] },
    tier_history: history,
    paid_tier: paidTier,
    pay,
    next_tier: nextTierRise(terms, paidTier, lockedSupplement),
    base_rise: baseRise,
    locked_supplement: roundCents(lockedSupplement),
    // The current quarter's KPIs and total; every quarter of the year, and the bonus so far.
    kpis: current?.kpis ?? [],
    // What could not be read for those KPIs ('events', 'measures', 'inputs'): an events KPI whose
    // events were not read is "Not tracked yet", never "Awaiting sign-off".
    kpis_unknown: current?.unknown ?? [],
    quarter_total: current?.quarter_total ?? null,
    // The year the quarters belong to; until this year's Q1 is locked also the year before, with its
    // bonus ("worked out once the year's quarters are signed off"). Each quarter has its `status`:
    // 'locked' (read from its stored row), 'provisional', or null when the stored rows could not be read.
    year: year.year,
    quarters: forViewer(year.quarters),
    quarter_results_unreadable: quarterResults === null,
    bonus_so_far: year.bonus_so_far,
    year_bonus: year.year_bonus,
    year_bonus_due: yearBonusDue,
    // Pay due month by month for the year so far, from last year's January while last year is shown (payDueMonths).
    months,
    // INCPLAN.3 — which of the plan's months and quarters are locked, any year (the entry panel shows
    // their figures read-only). Null when the stored quarters could not be read.
    locked_months: (results || []).filter((r) => r.status === 'locked').map((r) => String(r.month).slice(0, 10)).sort(),
    locked_quarters: quarterResults === null ? null : quarterResults.filter((r) => r.status === 'locked').map((r) => r.quarter).sort(),
    previous_year: year.previous_year ? { ...year.previous_year, quarters: forViewer(year.previous_year.quarters) } : null,
    inputs: inputRows,
    inputs_unreadable: inputsUnreadable,
    debt: debtFrom(terms, latest),
  }
}

/**
 * The list rows for plans the caller may already see. The paid tier comes from locked month results
 * only (no live member counts); pay now is then worked out as the plan page works it out (payNow); the bonus so far reads a locked quarter from its stored row, and makes one pinned
 * measures read per closed quarter not yet locked.
 */
export async function loadPlanList(db, plans) {
  const ids = plans.map((p) => p.id)
  const profileIds = [...new Set(plans.map((p) => p.profile_id))]
  const [versions, results, names] = await Promise.all([
    loadVersions(db, ids),
    loadMonthResults(db, ids),
    profileIds.length === 0
      ? { data: [], error: null }
      : db.from('profiles').select('id, full_name').in('id', profileIds).order('id').range(0, 999),
  ])
  if (names.error) throw new Error(`profile names read failed: ${names.error.message || names.error}`)
  const nameOf = new Map((names.data || []).map((p) => [p.id, p.full_name]))
  // Entered figures of every listed plan in one read; a failed read leaves every bonus unknown.
  let allInputs = null
  try {
    allInputs = await loadInputs(db, ids)
  } catch (err) {
    logError('incentive-plans', 'inputs read failed', { err })
  }
  // Stored quarters of every listed plan in one read; a failed read leaves every bonus unknown.
  let allQuarters = null
  try {
    allQuarters = await loadQuarterResults(db, ids)
  } catch (err) {
    logError('incentive-plans', 'quarter results read failed', { err })
  }
  const inputsFor = (planId) => (allInputs === null ? null : latestInputs(allInputs.filter((r) => r.plan_id === planId)))

  const data = []
  for (const plan of plans) {
    const today = await planToday(db, plan)
    const planVersions = versions.filter((v) => v.plan_id === plan.id)
    const version = currentVersion(planVersions, today)
    const row = {
      id: plan.id,
      profile_id: plan.profile_id,
      person_name: nameOf.get(plan.profile_id) ?? null,
      role_label: plan.role_label,
      location_ids: plan.location_ids,
      status: plan.status,
      state: planState(plan, today),
      starts_on: plan.starts_on,
      ends_on: plan.ends_on,
      paid_tier: null,
      provisional_pay: null,
      bonus_so_far: null,
      // How many quarters the bonus so far is over (0: none closed yet), and whether it could not be
      // read, so the list says "Starts after the first quarter" or "Not known yet", never a guess.
      bonus_quarters: null,
      // How many quarters of the year the plan covers: the bonus so far is over these, not four.
      bonus_of: null,
      bonus_unreadable: false,
    }
    if (version) {
      const month = `${today.slice(0, 7)}-01`
      // Past months come from stored results only, so a plan that has had a month end with no stored
      // result shows no tier and no pay ("open the plan"), never tier 0.
      const termsAt = (day) => currentVersion(planVersions, day)?.terms ?? version.terms
      const { paidTier, lockedSupplement } = await buildHistory(
        termsAt, plan, results.filter((r) => r.plan_id === plan.id), month, null, null)
      row.paid_tier = paidTier
      const latest = inputsFor(plan.id)
      // Pay now is the plan page's pay (payNow): the terms at the month's end, the base rise and the
      // debt milestones due this month, dated in the plan's first studio's zone.
      const zones = await planZones(db, { location_ids: plan.location_ids.slice(0, 1) })
      row.provisional_pay = payNow(month, paidTier, lockedSupplement, {
        rawInputs: allInputs === null ? null : allInputs.filter((r) => r.plan_id === plan.id),
        latest, zone: zones.get(plan.location_ids[0]), termsAt,
        onError: (err) => logError('incentive-plans', 'milestone dates read failed', { err, plan_id: plan.id }),
      })
      // The bonus so far from the closed quarters only (no live read of the open one). Inputs that
      // could not be read, or a read that fails, leave it unknown, never 0, and never fail the list.
      if (latest !== null && allQuarters !== null) {
        try {
          const year = await scoreYear(db, plan, {
            today,
            versions: planVersions,
            inputs: latest,
            closedOnly: true,
            previous: false,
            quarterResults: allQuarters.filter((r) => r.plan_id === plan.id),
            monthResults: results.filter((r) => r.plan_id === plan.id),
          })
          row.bonus_so_far = year.bonus_so_far.amount
          row.bonus_quarters = year.bonus_so_far.quarters
          row.bonus_of = year.bonus_so_far.of
        } catch (err) {
          logError('incentive-plans', 'bonus so far read failed', { err, plan_id: plan.id })
          row.bonus_unreadable = true
        }
      } else {
        row.bonus_unreadable = true
      }
    }
    data.push(row)
  }
  return data
}
