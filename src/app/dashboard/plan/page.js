// /dashboard/plan — INCPLAN.1. A person with one visible plan goes straight to it; someone who can
// see several (an organisation admin, an owner of every studio a plan covers) gets the list first.
// Pay information: only plans canSeePlan allows are ever read for this page.
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { visiblePlansQuery } from '@/lib/incentive-access'
import { loadPlanList } from '@/lib/incentive-plan-detail'
import { isOrgAdminSomewhere } from '@/lib/org-admin'
import { EmptyState } from '@/components/ui'
import PlanList from '@/components/incentives/PlanList'

export const dynamic = 'force-dynamic'

export default async function PlanIndexPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  const db = createServerClient()
  const plans = await visiblePlansQuery(db, user)

  if (plans.length === 0) {
    return <EmptyState title="No incentive plan" description="There is no incentive plan for you to see." />
  }
  if (plans.length === 1) redirect(`/dashboard/plan/${plans[0].id}`)

  const rows = await loadPlanList(db, plans)
  return (
    <div className="space-y-4">
      <PlanList rows={rows} />
      {isOrgAdminSomewhere(user) && (
        <p className="text-sm text-un1t-subtle">
          Add a plan, change its terms or end it in <Link href="/settings/incentive-plans" className="underline">settings</Link>.
        </p>
      )}
    </div>
  )
}
