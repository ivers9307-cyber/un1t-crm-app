import { getCurrentUser } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { hasPermission } from '@/lib/permissions'
import { PAGE } from '@/components/settings/SettingsPage'
import OffersEditorCard from '@/components/settings/OffersEditorCard'

export const dynamic = 'force-dynamic'

// OFFERSEDIT.1 — the studio's sale offers (public.sale_offers), until now set
// up only with SQL. Whoever sees Offer sales can read; owners and masters edit
// (the card asks the API).
export default async function OffersSettingsPage() {
  const user = await getCurrentUser()
  if (!user || !hasPermission(user, 'approvals_offer_purchases')) redirect('/')
  const locationId = user.activeLocation?.id
  if (!locationId) redirect('/settings')

  return (
    <div className={`${PAGE} max-w-[824px]`}>
      <OffersEditorCard locationId={locationId} />
    </div>
  )
}
