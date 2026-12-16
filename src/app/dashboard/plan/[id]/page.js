// /dashboard/plan/[id] — INCPLAN.1. One plan with its live scoring. A plan the caller may not see is
// the normal not-found page, the same as one that does not exist.
import { notFound, redirect } from 'next/navigation'
import Link from 'next/link'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { uuidLike } from '@/lib/schemas'
import { canSeePlan, visiblePlansQuery } from '@/lib/incentive-access'
import { loadPlanDetail } from '@/lib/incentive-plan-detail'
import { planToday } from '@/lib/incentive-plan-view'
import PlanView from '@/components/incentives/PlanView'

export const dynamic = 'force-dynamic'

const PLAN_COLUMNS = 'id, organization_id, profile_id, location_ids, role_label, starts_on, ends_on, status, created_by, created_at, updated_at'

export default async function PlanPage({ params }) {
  const { id } = await params
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!uuidLike.safeParse(id).success) notFound()

  const db = createServerClient()
  const found = await db.from('incentive_plans').select(PLAN_COLUMNS).eq('id', id).maybeSingle()
  if (found.error) throw new Error(`incentive plan read failed: ${found.error.message || found.error}`)
  const plan = found.data
  if (!plan || !canSeePlan(user, plan, await planToday(db, plan))) notFound()

  const [detail, locations, others] = await Promise.all([
    loadPlanDetail(db, plan, { user }),
    db.from('locations').select('id, name').in('id', plan.location_ids).order('id'),
    visiblePlansQuery(db, user),
  ])
  if (locations.error) throw new Error(`locations read failed: ${locations.error.message || locations.error}`)
  const nameOf = new Map((locations.data || []).map((l) => [l.id, l.name]))
  const studios = plan.location_ids.map((lid) => ({ id: lid, name: nameOf.get(lid) || 'Studio' }))

  return (
    <div className="space-y-4">
      {others.length > 1 && (
        <Link href="/dashboard/plan" className="inline-block text-sm text-un1t-subtle underline">All plans</Link>
      )}
      <PlanView detail={detail} studios={studios} />
    </div>
  )
}
