// SONOS.17 — studio music. Gated on the existing `device_control`
// permission (inherited from the retired Tapo devices page — it is already
// wired through the role templates and the nav union in layout.js, so
// repointing it beats minting an identical key).
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { hasRoleAtLocation } from '@/lib/role-at-location'
import { ADMIN_ROLES } from '@/lib/schemas'
import { PageHeader } from '@/components/ui'
import SonosScheduleClient from '@/components/automations/SonosScheduleClient'

export const dynamic = 'force-dynamic'

export default async function SonosPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!hasPermission(user, 'device_control')) redirect('/automations')

  const location = user.activeLocation

  return (
    <div className="max-w-7xl px-4 pb-8 md:px-8">
      <PageHeader
        title="Studio music"
        context={`Scheduled Sonos playback for ${location?.name || 'your studio'} — when the music starts, what plays, and how loud.`}
      />
      <SonosScheduleClient locationName={location?.name || ''} canConnect={hasRoleAtLocation(user, location?.id, ADMIN_ROLES)} />
    </div>
  )
}
