// /settings/incentive-plans — INCPLAN.1. Organisation admins only: create a plan, give it new terms
// from a date, end it. Everyone else is sent home (the routes answer 404 to them regardless).
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { activeOrganizationId, isActiveOrgAdmin } from '@/lib/org-admin'
import { visiblePlansQuery } from '@/lib/incentive-access'
import { loadPlanList } from '@/lib/incentive-plan-detail'
import IncentivePlansAdmin from '@/components/incentives/IncentivePlansAdmin'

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
    const links = await db.from('profile_locations').select('profile_id').in('location_id', studioIds).order('profile_id').range(0, 4999)
    if (links.error) throw new Error(`profile studios read failed: ${links.error.message || links.error}`)
    const profileIds = [...new Set((links.data || []).map((r) => r.profile_id))]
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

  return (
    <div className="p-8 max-w-5xl">
      <h2 className="text-2xl font-bold mb-1">Incentive plans</h2>
      <p className="text-sm text-un1t-subtle mb-6">
        Give a staff member an incentive plan, change its terms from a date, or end it. Pay figures here are provisional.
      </p>
      <IncentivePlansAdmin plans={rows} studios={studios} people={people} />
    </div>
  )
}
