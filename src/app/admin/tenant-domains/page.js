// /admin/tenant-domains — master-only manager for the DB tier of the
// multi-brand hostname registry (SAAS-8, mig 415). One row = one
// tenant domain live on the shared deployment, no deploy needed.

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { getLegacyBrandRows } from '@/lib/brands'
import { logError } from '@/lib/log'
import NoteStrip from '@/components/NoteStrip'
import SettingsPage from '@/components/settings/SettingsPage'
import TenantDomainsAdmin from '@/components/TenantDomainsAdmin'

export const dynamic = 'force-dynamic'

export default async function AdminTenantDomainsPage() {
  // Page-level master gate (the /admin layout is relaxed — STUDIO-GROUP.1).
  const user = await getCurrentUser()
  if (!user || user.profileRole !== 'master') redirect('/')

  const db = createServerClient()
  const [{ data: domains, error: domainsError }, { data: organizations, error: orgsError }, { data: locations, error: locationsError }] = await Promise.all([
    db.from('tenant_domains')
      .select('id, hostname, organization_id, location_id, brand, active, source, created_at, organizations:organization_id (name, slug), locations:location_id (name)')
      .order('hostname'),
    db.from('organizations').select('id, name, slug').order('name'),
    // Org-locations source for the optional per-location dropdown
    // (mig 432). Master reads every org's real studios; the form
    // filters to the picked org client-side. Host-anchor placeholders
    // excluded (they aren't real studios).
    db.from('locations')
      .select('id, name, organization_id')
      .eq('active', true)
      .eq('is_host_anchor', false)
      .order('name'),
  ])

  const failed = domainsError || orgsError || locationsError
  if (failed) logError('admin-tenant-domains', 'read failed', { err: failed })

  return (
    <SettingsPage
      wide
      title="Tenant domains"
      context="The web addresses that open an organisation's pages, or one studio's."
    >
      {failed ? (
        <NoteStrip>The domains could not be loaded. Reload the page to try again.</NoteStrip>
      ) : (
        <TenantDomainsAdmin
          initialDomains={domains || []}
          organizations={organizations || []}
          locations={locations || []}
          legacyDomains={getLegacyBrandRows()}
        />
      )}
    </SettingsPage>
  )
}
