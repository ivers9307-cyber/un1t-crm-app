// INCPLAN.1 — one incentive plan with its live scoring. A plan the caller may not see is a 404.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { uuidLike } from '@/lib/schemas'
import { canSeePlan } from '@/lib/incentive-access'
import { loadPlanDetail } from '@/lib/incentive-plan-detail'
import { planToday } from '@/lib/incentive-plan-view'

const PLAN_COLUMNS = 'id, organization_id, profile_id, location_ids, role_label, starts_on, ends_on, status, created_by, created_at, updated_at'
const notFound = () => NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })

export const GET = withAuth({ permission: null, location: false }, async ({ user, db, params }) => {
  if (!uuidLike.safeParse(params?.id).success) return notFound()
  const found = await db.from('incentive_plans').select(PLAN_COLUMNS).eq('id', params.id).maybeSingle()
  if (found.error) throw new Error(`incentive plan read failed: ${found.error.message || found.error}`)
  const plan = found.data
  if (!plan || !canSeePlan(user, plan, await planToday(db, plan))) return notFound()

  return NextResponse.json({ success: true, data: await loadPlanDetail(db, plan, { user }) })
})
