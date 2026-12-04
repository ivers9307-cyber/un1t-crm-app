// HIREFEE.1 — /host/billing: the venue hire fee per event, the saved card and
// the host's fees. Server-rendered and scoped to the signed-in host; it reads
// through loadHostBilling and passes plain data down (no function props reach
// a client component). Staff viewing as the host get the page read-only.

import { redirect } from 'next/navigation'
import { getCurrentHost } from '@/lib/host-auth'
import { createServerClient } from '@/lib/supabase'
import { loadHostBilling } from '@/lib/host-billing'
import { resolveHostOrgBrand } from '@/lib/host-org-brand'
import { PLATFORM_NAME } from '@/lib/brand-name'
import { logWarn } from '@/lib/log'
import HostBillingCard from '@/components/host/HostBillingCard'
import HostHireFeeList from '@/components/host/HostHireFeeList'
import { formatBillingMoney } from '@/components/host/host-billing-format'
import { HOST_H1, HOST_HINT, HOST_META } from '@/components/host/host-ui'

export const dynamic = 'force-dynamic'

export default async function HostBillingPage() {
  const session = await getCurrentHost()
  if (!session) redirect('/host/login')
  const host = session.host

  const db = createServerClient()
  let billing = null
  let failed = false
  try {
    billing = await loadHostBilling(db, host.id)
  } catch (e) {
    logWarn('host-billing', 'billing read failed', { err: e })
    failed = true
  }

  if (failed || !billing) {
    return (
      <div>
        <h1 className={HOST_H1}>Billing</h1>
        <p className={`mt-6 ${HOST_HINT}`}>Billing is unavailable right now.</p>
      </div>
    )
  }

  if (billing.fee_cents === 0 && billing.fees.length === 0) {
    return (
      <div>
        <h1 className={HOST_H1}>Billing</h1>
        <p className={`mt-6 ${HOST_HINT}`}>No venue hire fee applies to your events</p>
      </div>
    )
  }

  let orgName = PLATFORM_NAME
  try {
    orgName = (await resolveHostOrgBrand(db, host)).name || PLATFORM_NAME
  } catch (e) {
    logWarn('host-billing', 'brand unreadable', { err: e })
  }

  const viewOnly = !!session.impersonatedBy
  const publishableKeyPresent = !!process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
  const data = { ...billing, publishable_key_present: publishableKeyPresent }
  // HIREFEE.2 — Pay now offers the saved card only with its consent (the pay
  // route checks the same on the server). Display fields only.
  const savedCard = billing.card && billing.consent_at ? { brand: billing.card.brand, last4: billing.card.last4 } : null

  return (
    <div>
      <h1 className={HOST_H1}>Billing</h1>
      <p className={`${HOST_META} mt-2`}>
        Venue hire: {formatBillingMoney(billing.fee_cents, billing.currency)} per event, charged two days before.
      </p>
      <HostBillingCard billing={data} orgName={orgName} viewOnly={viewOnly} />
      <HostHireFeeList
        fees={billing.fees}
        currency={billing.currency}
        viewOnly={viewOnly}
        publishableKeyPresent={publishableKeyPresent}
        savedCard={savedCard}
        orgName={orgName}
        feeCents={billing.fee_cents}
      />
    </div>
  )
}
