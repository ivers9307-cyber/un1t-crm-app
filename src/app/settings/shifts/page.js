import { getCurrentUser } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { PAGE } from '@/components/settings/SettingsPage'
import ShiftTemplateManager from '@/components/ShiftTemplateManager'
import { MANAGER_ROLES } from '@/lib/schemas'

export const dynamic = 'force-dynamic'

export default async function ShiftSettingsPage() {
  const user = await getCurrentUser()
  if (!user || !MANAGER_ROLES.includes(user.role)) {
    redirect('/')
  }

  return (
    <div className={`${PAGE} max-w-5xl`}>
      <ShiftTemplateManager user={user} />
    </div>
  )
}
