// STUDIO-PIN.2 — /admin/studio-devices
//
// Master-only admin page for managing studio-device PIN auth:
//   - paired devices (Mac shells + iPads)
//   - trusted IP CIDRs per location
//
// The page is a thin server wrapper around the StudioDevicesManager
// client component, which does all the data fetching + mutations
// against the /api/admin/* endpoints in this PR.

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { logError } from '@/lib/log'
import SettingsPage from '@/components/settings/SettingsPage'
import StudioDevicesManager from '@/components/admin/StudioDevicesManager'

export const dynamic = 'force-dynamic'

export default async function StudioDevicesPage() {
  const user = await getCurrentUser()
  if (!user || user.profileRole !== 'master') {
    redirect('/')
  }

  // Locations list for the device-pair + IP-add forms. Master sees
  // every location.
  const db = createServerClient()
  const { data: locations, error } = await db
    .from('locations')
    .select('id, name')
    .eq('is_host_anchor', false)
    .order('name', { ascending: true })

  if (error) logError('admin-studio-devices', 'studio list read failed', { err: error })

  return (
    <SettingsPage
      wide
      title="Studio devices"
      context="The Macs and iPads staff sign in to with a PIN. Add the studio's internet address first, then pair each device and paste its one-time token into the device."
    >
      <StudioDevicesManager locations={locations || []} studiosUnread={Boolean(error)} />
    </SettingsPage>
  )
}
