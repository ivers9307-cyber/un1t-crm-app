// INCPLAN.1 — one incentive plan with its live scoring. A plan the caller may not see is a 404.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { uuidLike } from '@/lib/schemas'
import { canSeePlan } from '@/lib/incentive-access'
import { loadPlanMeasures } from '@/lib/incentive-measures'
import {
  currentVersion, loadVersions, loadMonthResults, buildHistory, provisionalPay, planToday, planZones, liveMonthEndTier,
  scoreKpis, liveTier, roundCents,
} from '@/lib/incentive-plan-view'
import { logError } from '@/lib/log'

const PLAN_COLUMNS = 'id, organization_id, profile_id, location_ids, role_label, starts_on, ends_on, status, created_by, created_at, updated_at'
const notFound = () => NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })

export const GET = withAuth({ permission: null, location: false }, async ({ user, db, params }) => {
  if (!uuidLike.safeParse(params?.id).success) return notFound()
  const found = await db.from('incentive_plans').select(PLAN_COLUMNS).eq('id', params.id).maybeSingle()
  if (found.error) throw new Error(`incentive plan read failed: ${found.error.message || found.error}`)
  const plan = found.data
  if (!plan || !canSeePlan(user, plan)) return notFound()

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
    terms, plan, results, month, measures ? liveTier(terms, byLocation) : null,
    liveMonthEndTier(db, plan, termsAt, zones))
  const scored = scoreKpis(terms, byLocation, plan.location_ids)

  return NextResponse.json({
    success: true,
    data: {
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
      pay: provisionalPay(terms, paidTier, lockedSupplement),
      locked_supplement: roundCents(lockedSupplement),
      kpis: scored.kpis,
      quarter_total: scored.quarter_total,
    },
  })
})
