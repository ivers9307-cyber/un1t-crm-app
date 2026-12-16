// INCPLAN.1 — end a plan (a person leaves the scheme). Organisation admins only; anyone else 404.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { validateBody } from '@/lib/validate'
import { incentivePlanEndSchema, uuidLike } from '@/lib/schemas'
import { canManagePlans } from '@/lib/incentive-access'
import { planToday } from '@/lib/incentive-plan-view'
import { checkedWrite } from '@/lib/checked-write'

const PLAN_COLUMNS = 'id, organization_id, profile_id, location_ids, role_label, starts_on, ends_on, status, created_by, created_at, updated_at'
const fail = (error, status) => NextResponse.json({ success: false, error }, { status })

export const POST = withAuth({ permission: null, location: false }, async ({ user, db, request, params }) => {
  if (!uuidLike.safeParse(params?.id).success) return fail('Not found', 404)
  const found = await db.from('incentive_plans').select(PLAN_COLUMNS).eq('id', params.id).maybeSingle()
  if (found.error) throw new Error(`incentive plan read failed: ${found.error.message || found.error}`)
  const plan = found.data
  if (!plan || !canManagePlans(user, plan.organization_id)) return fail('Not found', 404)

  const parsed = await validateBody(request, incentivePlanEndSchema, { allowEmpty: true })
  if (!parsed.ok) return parsed.response
  if (plan.status === 'ended') return fail('That plan has already ended', 409)
  const today = await planToday(db, plan)
  const endsOn = parsed.data.ends_on ?? today
  if (endsOn < plan.starts_on) return fail('A plan cannot end before it starts', 422)

  // A last day still to come only sets the date: the plan stays active ("ending") until that day
  // has passed. Today or earlier ends it now.
  const patch = endsOn > today
    ? { ends_on: endsOn, updated_at: new Date().toISOString() }
    : { status: 'ended', ends_on: endsOn, updated_at: new Date().toISOString() }
  const result = await checkedWrite('incentive-plans', () => db.from('incentive_plans')
    .update(patch)
    .eq('id', plan.id).eq('status', 'active').select(PLAN_COLUMNS),
  { message: 'could not end a plan', expectRows: 1, meta: { plan_id: plan.id } })
  if (!result.ok) {
    if (!result.error && result.rows === 0) return fail('That plan has already ended', 409)
    throw new Error('incentive plan end failed')
  }
  return NextResponse.json({ success: true, data: result.data[0] })
})
