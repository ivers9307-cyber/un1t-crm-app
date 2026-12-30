import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { redirect } from 'next/navigation'
import StaffForm from '@/components/StaffForm'
import BackLink from '@/components/BackLink'
import { PageHeader } from '@/components/ui'
import { PAGE } from '@/components/settings/SettingsPage'
import { loadStaffFormLocations } from '@/lib/staff-form-locations'
import { loadContractRules } from '@/lib/contract-queue'
import { logError } from '@/lib/log'

export const dynamic = 'force-dynamic'

export default async function NewStaffPage() {
  const user = await getCurrentUser()
  // Master OR owner-at-active-location can create staff. The
  // assignments wizard inside StaffForm further restricts WHICH
  // locations a non-master caller can grant access to.
  if (!user || (!user.isMaster && user.role !== 'owner')) redirect('/')

  const db = createServerClient()
  // STAFFFORMSETTINGS.1 — identity + unifi_configured, never `settings`
  // (it carried the customer agent's test phone numbers and every
  // integration's config into this page). A failed read is logged inside
  // and flagged to StaffForm, which still renders but says so and cannot be saved.
  const [{ locations, error: locationsError }, { data: templateRows, error: templatesError }] = await Promise.all([
    loadStaffFormLocations(db),
    // PERM-AUDIT.3 — role templates (mig 364) so new assignments
    // start at the role's EFFECTIVE defaults for the chosen location.
    db.from('location_role_permissions').select('location_id, role, employment_type, permissions'),
  ])

  // { [location_id]: { [role]: { [employment_type]: sparse blob } } }
  // (RECEPTION.2 — StaffForm merges 'all' + the form's current
  // employment type live.)
  const roleTemplates = {}
  for (const row of (templateRows || [])) {
    roleTemplates[row.location_id] = roleTemplates[row.location_id] || {}
    roleTemplates[row.location_id][row.role] = roleTemplates[row.location_id][row.role] || {}
    roleTemplates[row.location_id][row.role][row.employment_type || 'all'] = row.permissions || {}
  }

  // Per mig 051 — locations the caller is owner at, derived from the
  // resolved rolesByLocation map. Master gets every location.
  const callerOwnerLocationIds = user.isMaster
    ? locations.map(l => l.id)
    : Object.entries(user.rolesByLocation || {})
        .filter(([, r]) => r === 'owner')
        .map(([loc]) => loc)

  // ONBOARD.4 — so the form can say which contract they will get. Names only,
  // for the organisations of the studios this caller may add people to. A
  // failed read says nothing rather than something wrong.
  const orgIds = [...new Set(locations.filter(l => callerOwnerLocationIds.includes(l.id)).map(l => l.organization_id).filter(Boolean))]
  const contractRules = await loadContractRules(db, orgIds).catch((err) => {
    logError('staff-form', 'contract rules could not be read', { err: err?.message })
    return null
  })

  return (
    <div className={`${PAGE} max-w-[1000px]`}>
      <BackLink href="/settings/staff">Team members</BackLink>
      <PageHeader title="Add team member" context="Create a login for a new staff member" />
      <StaffForm
        locations={locations}
        locationsLoadFailed={!!locationsError}
        roleTemplatesLoadFailed={!!templatesError}
        callerIsMaster={!!user.isMaster}
        callerOwnerLocationIds={callerOwnerLocationIds}
        roleTemplates={roleTemplates}
        contractRules={contractRules}
      />
    </div>
  )
}
