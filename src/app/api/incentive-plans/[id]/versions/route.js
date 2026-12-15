// INCPLAN.1 — a change of terms is a new version from a date; earlier months keep the terms they
// were earned under. Organisation admins only; anyone else gets 404.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { validateBody } from '@/lib/validate'
import { incentivePlanVersionSchema, uuidLike } from '@/lib/schemas'
import { canManagePlans } from '@/lib/incentive-access'
import { planToday, loadMonthResults } from '@/lib/incentive-plan-view'
import { monthEndDay } from '@/lib/incentive-members'

const PLAN_COLUMNS = 'id, organization_id, profile_id, location_ids, role_label, starts_on, ends_on, status, created_by, created_at, updated_at'
const fail = (error, status) => NextResponse.json({ success: false, error }, { status })

export const POST = withAuth({ permission: null, location: false }, async ({ user, db, request, params }) => {
  if (!uuidLike.safeParse(params?.id).success) return fail('Not found', 404)
  const found = await db.from('incentive_plans').select(PLAN_COLUMNS).eq('id', params.id).maybeSingle()
  if (found.error) throw new Error(`incentive plan read failed: ${found.error.message || found.error}`)
  const plan = found.data
  if (!plan || !canManagePlans(user, plan.organization_id)) return fail('Not found', 404)

  const parsed = await validateBody(request, incentivePlanVersionSchema)
  if (!parsed.ok) return parsed.response
  const { effective_from, terms } = parsed.data
  if (plan.status !== 'active') return fail('That plan has ended', 409)
  const covered = new Set(terms.tiers.flatMap((t) => Object.keys(t.thresholds)))
  for (const loc of covered) {
    if (!plan.location_ids.includes(loc)) return fail('A tier names a studio the plan does not cover', 422)
  }

  // Past months keep the terms they were earned under: no version may reach back before the plan,
  // past its end, before this month in the studio's own zone, or into a month already locked.
  if (effective_from < plan.starts_on) return fail('Terms cannot start before the plan does', 422)
  if (plan.ends_on && effective_from > plan.ends_on) return fail('Terms cannot start after the plan ends', 422)
  const today = await planToday(db, plan)
  if (effective_from < `${today.slice(0, 7)}-01`) return fail('Terms cannot start in a month that has passed', 422)
  const results = await loadMonthResults(db, [plan.id])
  const lockedMonths = results.filter((r) => r.status === 'locked').map((r) => String(r.month).slice(0, 10)).sort()
  const lastLocked = lockedMonths[lockedMonths.length - 1]
  if (lastLocked && effective_from <= monthEndDay(`${lastLocked.slice(0, 7)}-01`)) {
    return fail('Terms cannot start in a month that is already locked', 422)
  }

  const inserted = await db.from('incentive_plan_versions').insert({
    plan_id: plan.id, effective_from, terms, created_by: user.id,
  }).select('id, plan_id, effective_from, terms, created_by, created_at').single()
  if (inserted.error) {
    if (inserted.error.code === '23505') return fail('Terms already start on that date', 409)
    throw new Error(`incentive plan version insert failed: ${inserted.error.message || inserted.error}`)
  }
  // updated_at has no trigger.
  const touched = await db.from('incentive_plans').update({ updated_at: new Date().toISOString() }).eq('id', plan.id).select('id')
  if (touched.error) throw new Error(`incentive plan update failed: ${touched.error.message || touched.error}`)
  return NextResponse.json({ success: true, data: inserted.data }, { status: 201 })
})
