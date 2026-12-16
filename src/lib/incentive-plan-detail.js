// INCPLAN.1 — what the plan routes and the plan pages both show: one plan with its live scoring, and
// the list rows. One place, so the page and the API give one answer. Access is the caller's job
// (canSeePlan / visiblePlansQuery) before these are called.
import { debtMilestones } from '@shared/incentive-scoring'
import { loadPlanMeasures } from '@/lib/incentive-measures'
import {
  currentVersion, loadVersions, loadMonthResults, buildHistory, provisionalPay, baseFor, nextTierRise, planToday, planZones, monthEndTier,
  liveTier, roundCents,
} from '@/lib/incentive-plan-view'
import { planState, canReadFullInputs } from '@/lib/incentive-access'
import { loadInputs, latestInputs, redactInputsForViewer } from '@/lib/incentive-inputs'
import { scoreYear, scoreQuarter, quarterKey } from '@/lib/incentive-quarters'
import { logError } from '@/lib/log'

const byPeriod = (a, b) => `${a.kind}|${a.period}|${a.location_id ?? ''}`.localeCompare(`${b.kind}|${b.period}|${b.location_id ?? ''}`)

/** The latest base rise entered ({ delivered_on }), or null: not delivered, or not read (`latest` null). */
function baseRiseFrom(latest) {
  const row = latest ? [...latest.values()].find((r) => r.kind === 'base_rise') : null
  return typeof row?.value?.delivered_on === 'string' ? { delivered_on: row.value.delivered_on } : null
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
  const confirmed = rows.filter((r) => r.kind === 'debt_milestone')
    .map((r) => Number(String(r.period).slice(1)))
    .sort((a, b) => a - b)
  const m = debtMilestones(terms, { opening, balances: balances.map((b) => b.amount), confirmed })
  return { opening, balances, ...m, earned: roundCents(m.earned), unreadable: false }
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
  let latest = null
  try {
    latest = latestInputs(await loadInputs(db, [plan.id]))
  } catch (err) {
    logError('incentive-plans', 'inputs read failed', { err, plan_id: plan.id })
  }
  const inputsUnreadable = latest === null

  const byLocation = measures?.byLocation ?? {}
  const month = measures?.month ?? `${today.slice(0, 7)}-01`
  const terms = version.terms
  // Every month from the plan's start: a stored result's tier, else the month end's live tier (with an
  // entered qualifying count standing in for one the record could not give, as the month snapshot reads
  // it); an unknown count is an unknown tier (never 0), and an unknown paid tier shows no pay beyond the base.
  const zones = await planZones(db, plan)
  const termsAt = (day) => currentVersion(versions, day)?.terms ?? terms
  const { history, paidTier, lockedSupplement } = await buildHistory(
    termsAt, plan, results, month, measures ? liveTier(terms, byLocation) : null,
    monthEndTier(db, plan, termsAt, zones, latest, { onError: 'null' }))

  const year = await scoreYear(db, plan, { today, versions, inputs: latest, measures })
  // The quarter the page leads with: the open one; for a plan that has ended, its last (scoreYear
  // leads with the year it ended in, so never a quarter after its last day). Only a plan that has not
  // started yet has no quarter: it shows today's quarter on the live figures, with no quarter listed.
  const current = year.quarters.find((q) => !q.closed)
    ?? year.quarters[year.quarters.length - 1]
    ?? (plan.starts_on > today ? await scoreQuarter(db, plan, versions, latest, quarterKey(today), { today, measures }) : null)

  const baseRise = baseRiseFrom(latest)
  const pay = payFor(terms, paidTier, lockedSupplement, month, latest)

  // The holder reads no event sales (business takings): only those who read the figures as entered do.
  const full = canReadFullInputs(user, plan)
  const forViewer = (quarters) => (full ? quarters : quarters.map(({ events: _sales, ...q }) => q))
  const inputRows = latest === null ? null : redactInputsForViewer(
    [...latest.values()]
      .map(({ kind, location_id, period, value, reason, entered_by, entered_at }) => ({ kind, location_id, period, value, reason, entered_by, entered_at }))
      .sort(byPeriod),
    { full })

  return {
    plan,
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
    // The year the quarters belong to; from January to March also the year before, with its bonus
    // ("worked out once the year's quarters are signed off").
    year: year.year,
    quarters: forViewer(year.quarters),
    bonus_so_far: year.bonus_so_far,
    year_bonus: year.year_bonus,
    previous_year: year.previous_year ? { ...year.previous_year, quarters: forViewer(year.previous_year.quarters) } : null,
    inputs: inputRows,
    inputs_unreadable: inputsUnreadable,
    debt: debtFrom(terms, latest),
  }
}

/**
 * The list rows for plans the caller may already see. Pay comes from stored month results only (no live
 * member counts); the bonus so far makes up to three pinned measures reads per plan, one per closed
 * quarter, until stage 3's stored quarter results replace them.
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
      row.provisional_pay = payFor(version.terms, paidTier, lockedSupplement, month, latest)
      // The bonus so far from the closed quarters only (no live read of the open one). Inputs that
      // could not be read, or a read that fails, leave it unknown, never 0, and never fail the list.
      if (latest !== null) {
        try {
          const year = await scoreYear(db, plan, { today, versions: planVersions, inputs: latest, closedOnly: true })
          row.bonus_so_far = year.bonus_so_far.amount
          row.bonus_quarters = year.bonus_so_far.quarters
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
