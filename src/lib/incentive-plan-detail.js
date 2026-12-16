// INCPLAN.1 — what the plan routes and the plan pages both show: one plan with its live scoring, and
// the list rows. One place, so the page and the API give one answer. Access is the caller's job
// (canSeePlan / visiblePlansQuery) before these are called.
import { loadPlanMeasures } from '@/lib/incentive-measures'
import {
  currentVersion, loadVersions, loadMonthResults, buildHistory, provisionalPay, baseFor, nextTierRise, planToday, planZones, liveMonthEndTier,
  scoreKpis, liveTier, roundCents,
} from '@/lib/incentive-plan-view'
import { planState } from '@/lib/incentive-access'
import { logError } from '@/lib/log'

/** One plan with its terms, history, pay and KPI levels. Throws only on a failed stored read. */
export async function loadPlanDetail(db, plan) {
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
  const byLocation = measures?.byLocation ?? {}
  const month = measures?.month ?? `${today.slice(0, 7)}-01`
  const terms = version.terms
  // Every month from the plan's start: a stored result's tier, else the month end's live tier; an
  // unknown count is an unknown tier (never 0), and an unknown paid tier shows no pay beyond the base.
  const zones = await planZones(db, plan)
  const termsAt = (day) => currentVersion(versions, day)?.terms ?? terms
  const { history, paidTier, lockedSupplement } = await buildHistory(
    termsAt, plan, results, month, measures ? liveTier(terms, byLocation) : null,
    liveMonthEndTier(db, plan, termsAt, zones))
  const scored = scoreKpis(terms, byLocation, plan.location_ids)
  const baseRise = null // read in Task 6; until then the base is the terms' base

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
    pay: provisionalPay(terms, paidTier, lockedSupplement, { base: baseFor(terms, month, baseRise) }),
    next_tier: nextTierRise(terms, paidTier, lockedSupplement),
    base_rise: baseRise,
    locked_supplement: roundCents(lockedSupplement),
    kpis: scored.kpis,
    quarter_total: scored.quarter_total,
  }
}

/** The list rows for plans the caller may already see. The list reads no live figures. */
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

  const data = []
  for (const plan of plans) {
    const today = await planToday(db, plan)
    const version = currentVersion(versions.filter((v) => v.plan_id === plan.id), today)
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
    }
    if (version) {
      const month = `${today.slice(0, 7)}-01`
      // Past months come from stored results only, so a plan that has had a month end with no stored
      // result shows no tier and no pay ("open the plan"), never tier 0.
      const termsAt = (day) => currentVersion(versions.filter((v) => v.plan_id === plan.id), day)?.terms ?? version.terms
      const { paidTier, lockedSupplement } = await buildHistory(
        termsAt, plan, results.filter((r) => r.plan_id === plan.id), month, null, null)
      row.paid_tier = paidTier
      row.provisional_pay = provisionalPay(version.terms, paidTier, lockedSupplement, { base: baseFor(version.terms, month, null) })
      // No bonus until a quarter is scored; the profit gate is not tracked yet (stage 2).
      row.bonus_so_far = null
    }
    data.push(row)
  }
  return data
}
