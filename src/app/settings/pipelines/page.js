import { getCurrentUser } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { MANAGER_ROLES } from '@/lib/schemas'
import { PAGE } from '@/components/settings/SettingsPage'
import BoardList from '@/components/pipelines/BoardList'

export const dynamic = 'force-dynamic'

export default async function PipelinesSettingsPage() {
  const user = await getCurrentUser()
  if (!user || !MANAGER_ROLES.includes(user.role)) redirect('/')
  const locationId = user.activeLocation?.id
  if (!locationId) redirect('/settings')

  return (
    <div className={`${PAGE} max-w-[824px]`}>
      <BoardList locationId={locationId} />
    </div>
  )
}
