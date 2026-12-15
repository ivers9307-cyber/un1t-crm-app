// INCPLAN.1 — a change of terms is a new version from a date; earlier months keep the terms they
// were earned under. Organisation admins only; anyone else gets 404.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { validateBody } from '@/lib/validate'
import { incentivePlanVersionSchema, uuidLike } from '@/lib/schemas'
import { canManagePlans } from '@/lib/incentive-access'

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
