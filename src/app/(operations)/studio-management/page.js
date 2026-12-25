// /studio-management — operator surface for on-site studio actions.
//
// Today: remote unlock for any UniFi-controlled door at the active
// location. Future: alarm arm/disarm, camera live feeds, etc.
// Single permission key (`studio_management`) gates the whole route.

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { PageHeader } from '@/components/ui'
import StudioManagementPanel from '@/components/StudioManagementPanel'

export const dynamic = 'force-dynamic'

export default async function StudioManagementPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!hasPermission(user, 'studio_management')) redirect('/')

  return (
    <div className="max-w-4xl px-4 py-5 md:px-8">
      <PageHeader title="Studio management" context={`On-site actions for ${user.activeLocation?.name || 'your active location'}.`} />
      <StudioManagementPanel />
    </div>
  )
}
