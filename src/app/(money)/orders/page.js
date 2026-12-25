// /orders — operator-facing list of every paid (or attempted)
// transaction across all sources (race signups, car deposits,
// future revenue streams). Manager+ at the user's active location;
// master sees all locations.

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { MANAGER_ROLES } from '@/lib/schemas'
import { PageHeader } from '@/components/ui'
import OrdersTable from '@/components/OrdersTable'
import OrdersSummary from '@/components/OrdersSummary'

export const dynamic = 'force-dynamic'

export default async function OrdersIndexPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!MANAGER_ROLES.includes(user.role)) redirect('/')
  // Per-location feature gate + per-user permission, mig 092 audit.
  if (!hasPermission(user, 'orders')) redirect('/')

  return (
    <div className="max-w-6xl px-4 py-5 md:px-8">
      <PageHeader
        title="Orders"
        context="Every payment the CRM takes: races, car deposits, trials, offers, class bookings, donations, payment links and class fees."
      />
      <OrdersSummary>
        <OrdersTable />
      </OrdersSummary>
    </div>
  )
}
