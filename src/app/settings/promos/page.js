import { getCurrentUser } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { MANAGER_ROLES } from '@/lib/schemas'
import { PAGE } from '@/components/settings/SettingsPage'
import CorpPromosCard from '@/components/settings/CorpPromosCard'

export const dynamic = 'force-dynamic'

// WAYSIN.4 — the studio's corporate and partner promos (public.corp_promos,
// mig 816). Managers read; owners and masters edit (the card asks the API).
export default async function PromosSettingsPage() {
  const user = await getCurrentUser()
  if (!user || !MANAGER_ROLES.includes(user.role)) redirect('/')
  const locationId = user.activeLocation?.id
  if (!locationId) redirect('/settings')

  return (
    <div className={`${PAGE} max-w-[824px]`}>
      <CorpPromosCard locationId={locationId} />
    </div>
  )
}
