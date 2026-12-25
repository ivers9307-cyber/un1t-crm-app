// /admin/matrix — Master-only platform admin view.
//
// Two stacked sections:
//   1. Feature Matrix (editable) — locations × per-location feature
//      gates, grouped by organization. Reuses the toggle pattern from
//      LocationFeatures (mig 032) but shown in a grid instead of one
//      location at a time.
//   2. Access Matrix (read-only in v1) — every staff member × every
//      location, cells show role assignment. Click a row to jump to
//      the existing StaffForm at /settings/staff/[id] for editing.
//      Editable inline in v2.
//
// Data fetching is server-side (this is a server component) so RLS
// reflects the master's full visibility. The components themselves
// are client components for the interactive bits.

import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { USER_LOCATION_COLUMNS, toUserLocation } from '@/lib/location-secrets'
import { logError } from '@/lib/log'
import { buttonClasses } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import SettingsPage from '@/components/settings/SettingsPage'
import { Section } from '@/components/admin/parts'
import AdminFeatureMatrix from '@/components/AdminFeatureMatrix'
import AdminAccessMatrix from '@/components/AdminAccessMatrix'
import AddOrganizationButton from '@/components/AddOrganizationButton'

export const dynamic = 'force-dynamic'

export default async function AdminMatrixPage() {
  // STUDIO-GROUP.1 — page-level master gate (layout relaxed).
  const user = await getCurrentUser()
  if (!user || user.profileRole !== 'master') redirect('/')

  const db = createServerClient()

  const [orgsRes, locsRes, staffRes] = await Promise.all([
    db.from('organizations').select('*').eq('active', true).order('name'),
    db.from('locations').select(USER_LOCATION_COLUMNS).eq('active', true).eq('is_host_anchor', false).order('name'),
    db
      .from('profiles')
      .select(`
        id, full_name, email, role, active,
        profile_locations ( location_id, role, is_default )
      `)
      .eq('active', true)
      .order('full_name'),
  ])

  const failed = orgsRes.error || locsRes.error || staffRes.error
  if (failed) logError('admin-matrix', 'read failed', { err: failed })

  const organizations = orgsRes.data || []
  // STAFFPROFILEPICK.1 — both matrices are client components; they read id,
  // name, features and organization_id. Identity columns only (no settings,
  // no config), picked again at the source.
  const locations = (locsRes.data || []).map(toUserLocation)
  const staff = staffRes.data || []

  // Group locations by organization for both matrix renders. We do
  // this once here in the server component so both child components
  // get the same shape and the grouping logic isn't duplicated.
  const locationsByOrg = {}
  for (const org of organizations) locationsByOrg[org.id] = []
  for (const loc of locations) {
    if (loc.organization_id && locationsByOrg[loc.organization_id]) {
      locationsByOrg[loc.organization_id].push(loc)
    }
  }

  // Organizations with no locations are skipped by both matrices (their
  // rows/columns are location-driven), which makes a freshly created org
  // look like the creation silently failed — and users can't be assigned
  // to it because assignments attach to locations, not orgs. Surface
  // them explicitly with the next step instead of hiding them.
  const emptyOrgs = organizations.filter((org) => (locationsByOrg[org.id] || []).length === 0)

  return (
    <SettingsPage
      wide
      title="Platform admin"
      context="What each location can use, and who has a role where, across every organisation."
      action={(
        <div className="flex flex-wrap gap-2">
          <AddOrganizationButton />
          {/* SAAS4-P2 — the guided flow (org → location → owner invite →
              branding → subdomain). AddOrganizationButton stays for the
              bare add-an-org case. */}
          <Link href="/admin/tenants/new" className={buttonClasses()}>New tenant</Link>
        </div>
      )}
    >
      {failed ? (
        <NoteStrip>This page could not be loaded in full, so nothing is shown. Reload the page to try again.</NoteStrip>
      ) : (
        <div className="space-y-12">
          {emptyOrgs.length > 0 && (
            <NoteStrip tone="apricot">
              {emptyOrgs.map((o) => o.name).join(', ')} {emptyOrgs.length === 1 ? 'has' : 'have'} no locations yet, so{' '}
              {emptyOrgs.length === 1 ? 'it is' : 'they are'} not shown below and nobody can be given a role there.{' '}
              <Link href="/settings/locations/new" className={TEXT_LINK}>Add the first location</Link>
            </NoteStrip>
          )}
          <Section
            title="Features"
            hint="Turn one off and it disappears from the menu, on the web and the phone, for everyone at that location. Alerts are personal, so they are not here."
          >
            <AdminFeatureMatrix organizations={organizations} locationsByOrg={locationsByOrg} />
          </Section>
          <Section title="Access" hint="Each person's role at each location. A master sees everything, whatever their roles.">
            <AdminAccessMatrix organizations={organizations} locationsByOrg={locationsByOrg} staff={staff} />
          </Section>
        </div>
      )}
    </SettingsPage>
  )
}
