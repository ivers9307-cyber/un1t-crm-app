import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { redirect } from 'next/navigation'
import { PageHeader } from '@/components/ui'
import LocationForm from '@/components/LocationForm'
import { PAGE } from '@/components/settings/SettingsPage'
import { logError } from '@/lib/log'

export const dynamic = 'force-dynamic'

export default async function NewLocationPage() {
  const user = await getCurrentUser()
  // Master only — only the platform admin can mint new locations
  // (mig 033). Owners are studio-level admins.
  if (!user || user.role !== 'master') redirect('/')

  // Fetch organizations for the LocationForm picker (mig 079).
  // Master sees every active org; the form requires one for new
  // locations because locations.organization_id is NOT NULL.
  const db = createServerClient()
  const { data: organizations, error: organizationsErr } = await db
    .from('organizations')
    .select('*')
    .eq('active', true)
    .order('name')

  if (organizationsErr) logError('settings/locations/new', 'organizations read failed', { err: organizationsErr.message })

  return (
    <div className={`${PAGE} max-w-[824px]`}>
      <PageHeader title="Add a studio" context="Its integrations are connected afterwards, in Settings → Integrations." />
      <LocationForm callerRole={user.role} organizations={organizations || []} organizationsLoadFailed={!!organizationsErr} />
    </div>
  )
}
