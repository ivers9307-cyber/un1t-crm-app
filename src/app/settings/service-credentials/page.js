// /settings/service-credentials — master-only credentials store for
// third-party services (Strava, Garmin, Apple Health).
//
// ADMIN.2h Task 1 — moved out of /admin (was /admin/integrations),
// relabelled "Service credentials" to disambiguate from
// /settings/integrations-hub (the per-location Glofox/Xero/WhatsApp/
// Instagram/Meta Ads connections). Gate is standalone below
// (page-level master-only), unaffected by the move.

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import LoadProblem from '@/components/LoadProblem'
import SettingsPage from '@/components/settings/SettingsPage'
import { logError } from '@/lib/log'
import IntegrationsAdmin from '@/components/IntegrationsAdmin'

export const dynamic = 'force-dynamic'

export default async function AdminIntegrationsPage() {
  // STUDIO-GROUP.1 — page-level master gate (layout relaxed).
  const user = await getCurrentUser()
  if (!user || user.profileRole !== 'master') redirect('/')

  const db = createServerClient()
  const { data: integrations, error } = await db
    .from('service_integrations')
    .select('*')
    .order('display_name', { ascending: true })
  if (error) logError('settings-service-credentials', 'integrations unreadable', { code: error.code ?? null })

  return (
    <SettingsPage
      title="Service integrations"
      context="Third-party app credentials: Strava, Garmin, Apple Health. Members can connect their accounts only when an integration is configured (client_id + client_secret) and toggled on. Apply for the OAuth app on the provider's developer portal first, then paste the credentials here."
    >
      {error
        ? <LoadProblem title="The service integrations could not be loaded." />
        : <IntegrationsAdmin initial={integrations || []} />}
    </SettingsPage>
  )
}
