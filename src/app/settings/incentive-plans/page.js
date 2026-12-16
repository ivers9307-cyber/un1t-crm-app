// /settings/incentive-plans — INCPLAN.1. Organisation admins only: create a plan, give it new terms
// from a date, end it. INCPLAN.3: lock and reopen months and quarters (the lock panel). Everyone else is sent home (the routes answer 404 to them regardless).
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { selectAll } from '@/lib/select-all'
import { activeOrganizationId, isActiveOrgAdmin } from '@/lib/org-admin'
import { visiblePlansQuery } from '@/lib/incentive-access'
import { loadPlanList } from '@/lib/incentive-plan-detail'
import { loadNeedsYou } from '@/lib/incentive-needs-you'
import { loadLockPanel } from '@/lib/incentive-lock-panel'
import { logError } from '@/lib/log'
import IncentivePlansAdmin from '@/components/incentives/IncentivePlansAdmin'
import NeedsYou from '@/components/incentives/NeedsYou'
import LockPanel from '@/components/incentives/LockPanel'

export const dynamic = 'force-dynamic'

export default async function IncentivePlansSettingsPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!isActiveOrgAdmin(user)) redirect('/')
  const orgId = activeOrganizationId(user)

  const db = createServerClient()
  const locations = await db.from('locations').select('id, name').eq('organization_id', orgId).order('name').range(0, 999)
  if (locations.error) throw new Error(`locations read failed: ${locations.error.message || locations.error}`)
  const studios = (locations.data || []).map((l) => ({ id: l.id, name: l.name }))
  const studioIds = studios.map((s) => s.id)

  // Who can be given a plan: an active, non-contractor person who works at one of the studios.
  let people = []
  if (studioIds.length > 0) {
    const links = await selectAll((from, to) => db.from('profile_locations')
      .select('profile_id, location_id').in('location_id', studioIds).order('profile_id').order('location_id').range(from, to))
    const profileIds = [...new Set(links.map((r) => r.profile_id))]
    if (profileIds.length > 0) {
      const profiles = await db.from('profiles')
        .select('id, full_name, employment_type, is_service_account, deleted_at, active')
        .in('id', profileIds).order('full_name').range(0, 999)
      if (profiles.error) throw new Error(`profiles read failed: ${profiles.error.message || profiles.error}`)
      people = (profiles.data || [])
        .filter((p) => p.active !== false && !p.is_service_account && !p.deleted_at && p.employment_type !== 'contractor')
        .map((p) => ({ id: p.id, name: p.full_name || 'Unnamed' }))
    }
  }

  const plans = (await visiblePlansQuery(db, user)).filter((p) => p.organization_id === orgId)
  const rows = await loadPlanList(db, plans)
  let needs = []
  let needsFailed = false
  try { needs = (await loadNeedsYou(db, user)).filter((i) => plans.some((p) => p.id === i.plan_id)) } catch (err) {
    logError('incentive-needs-you', 'needs you read failed', { err })
    needsFailed = true
  }
  // INCPLAN.3 — the lock panel: the organisation's ended months and quarters and which are locked.
  let lockPeriods = null
  try { lockPeriods = await loadLockPanel(db, plans) } catch (err) {
    logError('incentive-lock-panel', 'lock panel read failed', { err })
  }

  return (
    <div className="p-8 max-w-5xl">
      <h2 className="text-2xl font-bold mb-1">Incentive plans</h2>
      <p className="text-sm text-un1t-subtle mb-6">
        Give a staff member an incentive plan, change its terms from a date, or end it. Pay figures here are provisional.
      </p>
      <div className="mb-6"><NeedsYou items={needs} error={needsFailed} /></div>
      <div className="mb-6">
        <LockPanel
          organizationId={orgId}
          periods={lockPeriods}
          error={lockPeriods === null}
          needs={needsFailed ? null : needs}
          plans={rows.map((r) => ({ id: r.id, person_name: r.person_name }))}
          studios={studios}
        />
      </div>
      <IncentivePlansAdmin plans={rows} studios={studios} people={people} />
    </div>
  )
}
