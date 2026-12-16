// /dashboard/plan/[id] — INCPLAN.1. One plan with its live scoring. A plan the caller may not see is
// the normal not-found page, the same as one that does not exist.
import { notFound, redirect } from 'next/navigation'
import Link from 'next/link'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { uuidLike } from '@/lib/schemas'
import { canSeePlan, canManagePlans, visiblePlansQuery } from '@/lib/incentive-access'
import { loadPlanDetail } from '@/lib/incentive-plan-detail'
import { planToday } from '@/lib/incentive-plan-view'
import { loadNeedsYou } from '@/lib/incentive-needs-you'
import { logError } from '@/lib/log'
import PlanView from '@/components/incentives/PlanView'

export const dynamic = 'force-dynamic'

const PLAN_COLUMNS = 'id, organization_id, profile_id, location_ids, role_label, starts_on, ends_on, status, created_by, created_at, updated_at'

/** The names of the people who entered the plan's figures, by profile id. */
async function enteredByNames(db, inputs) {
  const ids = [...new Set((inputs || []).map((r) => r.entered_by).filter(Boolean))]
  const names = {}
  if (ids.length === 0) return names
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('profiles').select('id, full_name').in('id', ids).order('id').range(from, from + 999)
    if (error) throw new Error(`profile names read failed: ${error.message || error}`)
    for (const p of data || []) names[p.id] = p.full_name
    if ((data || []).length < 1000) break
  }
  return names
}

export default async function PlanPage({ params }) {
  const { id } = await params
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!uuidLike.safeParse(id).success) notFound()

  const db = createServerClient()
  const found = await db.from('incentive_plans').select(PLAN_COLUMNS).eq('id', id).maybeSingle()
  if (found.error) throw new Error(`incentive plan read failed: ${found.error.message || found.error}`)
  const plan = found.data
  if (!plan) notFound()
  // The plan's studio day: who may see it, and (for the entry panel) which months have ended.
  const today = await planToday(db, plan)
  if (!canSeePlan(user, plan, today)) notFound()

  const [detail, locations, others] = await Promise.all([
    loadPlanDetail(db, plan, { user }),
    db.from('locations').select('id, name, timezone').in('id', plan.location_ids).order('id'),
    visiblePlansQuery(db, user),
  ])
  if (locations.error) throw new Error(`locations read failed: ${locations.error.message || locations.error}`)
  const nameOf = new Map((locations.data || []).map((l) => [l.id, l.name]))
  const studios = plan.location_ids.map((lid) => ({ id: lid, name: nameOf.get(lid) || 'Studio' }))
  // The plan's clock is its first studio's (planToday); the entry panel shows "entered on" in it.
  const zone = (locations.data || []).find((l) => l.id === plan.location_ids[0])?.timezone || 'UTC'

  // Only an organisation admin gets the entry panel, with the names of who entered each figure.
  const canManage = canManagePlans(user, plan.organization_id)
  const names = canManage ? await enteredByNames(db, detail.inputs) : {}
  // The figures still due for this plan (month-end counts, earlier periods): the entry panel gives each
  // a form. A failed read is said on the panel (null), never read as "nothing due".
  let outstanding = []
  if (canManage) {
    try {
      outstanding = (await loadNeedsYou(db, user)).filter((i) => i.plan_id === plan.id)
    } catch (err) {
      logError('incentive-needs-you', 'needs you read failed', { err, plan_id: plan.id })
      outstanding = null
    }
  }

  return (
    <div className="space-y-4">
      {others.length > 1 && (
        <Link href="/dashboard/plan" className="inline-block text-sm text-un1t-subtle underline">All plans</Link>
      )}
      <PlanView detail={detail} studios={studios} canManage={canManage} names={names} zone={zone} today={today} outstanding={outstanding} />
    </div>
  )
}
