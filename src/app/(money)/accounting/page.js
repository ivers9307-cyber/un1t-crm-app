// src/app/accounting/page.js
//
// RCOV.P0/P2 — /accounting: the receipt-coverage hub. Master + owner
// only by default (accounting_hub permission, same tier as
// invoices_inbox). Server component does the auth gate + hands the
// active location's display name down; AccountingTabs hosts the
// Coverage / Exceptions / Runs & health panels, each owning its own
// data fetching.
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { PageHeader } from '@/components/ui'
import AccountingTabs from '@/components/accounting/AccountingTabs'
import HuntInboxesCard from '@/components/accounting/HuntInboxesCard'
import EventFeesCard from '@/components/accounting/EventFeesCard'
import { isActiveOrgAdmin } from '@/lib/org-admin'

export const dynamic = 'force-dynamic'

export default async function AccountingPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login?redirect=/accounting')
  if (!hasPermission(user, 'accounting_hub')) redirect('/dashboard')

  return (
    <div className="max-w-6xl px-4 py-5 md:px-8">
      <PageHeader title="Accounting" context="Receipts to match, bills to pay and bookkeeping health for this location." />
      <AccountingTabs locationName={user.activeLocation?.name || ''} />
      <div className="mt-8 space-y-5">
        <HuntInboxesCard />
        {/* C18 ORGROLE.1 — the org-wide event-fee report is for organisation
            admins (GET /api/accounting/event-fees' rule). */}
        {isActiveOrgAdmin(user) && <EventFeesCard />}
      </div>
    </div>
  )
}
