// APPROVALS.1 — central approvals dashboard.
//
// Aggregates everything awaiting the operator's review across the
// platform: customer items and team and money items (invoices, expenses,
// time off, swaps...). Most are decided on their card; a few open their
// own page.
//
// Access (APPROVALS-PERCAT.1): `approvals_inbox` is now a DERIVED
// permission — visible iff the Approvals feature is enabled at the
// active location AND the user holds ≥1 of the six per-category
// approval grants. The registry gates each tab on its own
// permissionKey, so users only see the categories they can approve.
// Default holders: master + owner (all six); manager + head_coach
// (agent requests, time off, shift swaps); staff + reception (none).

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { PageHeader } from '@/components/ui'
import ApprovalsInbox from '@/components/ApprovalsInbox'

export const dynamic = 'force-dynamic'

export default async function ApprovalsPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login?redirect=/approvals')
  if (!hasPermission(user, 'approvals_inbox')) redirect('/dashboard')

  return (
    <div className="mx-auto max-w-6xl px-4 py-5 md:px-7">
      <PageHeader
        title="Approvals"
        context="Everything waiting on you. Most items are decided right here; a few open their own page."
      />
      <ApprovalsInbox timezone={user.activeLocation?.timezone ?? null} activeStudioId={user.activeLocation?.id ?? null} />
    </div>
  )
}
