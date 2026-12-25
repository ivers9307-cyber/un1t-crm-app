// INTEG-D1 — /settings/billing: the tenant-side "Billing & usage"
// page (Integrations & Monetisation plan, approved mockup IA).
//
// PINNING-GATED: an org with zero active tier pinnings (every real
// org today — UN1T Group, CCF Autos) sees ONE quiet empty state and
// nothing else; the whole surface is inert until the master pins a
// plan. Per pinned location: plan block, month-to-date meters vs
// allowance,
// wallet (balance + month-end expiry on the platform billing calendar,
// D5: 00:00 Irish time on the 1st, also shown on the studio's clock when
// its zone differs (TZ.11a) + late-month lapse
// warning + last-20 ledger + auto-top-up config), then org-level
// invoices (empty state v1) and billing contact (disabled — no
// columns yet).
//
// Auth (C18 ORGROLE.1): an organisation admin of the active org, the
// API route's rule — billing is an ownership surface end to end.
// (Before: owner/master at the active studio + `settings`.) Same permissions decision as M3: NO new
// WEB_PERMISSIONS key — billing rides the existing `settings` key,
// which already has a mobile counterpart (staff_management
// webEquivalent), and the WEB_ONLY_OK notes already record that
// billing-class sub-features of `settings` stay web-only.
//
// INTEG-C2b lights up the wallet card (fixed-denomination Stripe
// top-up buttons) and the invoices section (TU top-up invoices, last
// 24) — both still pinning-gated, so nothing changes for real orgs
// today. ?topup=success|cancelled is Stripe Checkout's return leg
// (informational banner only — the wallet credit itself lands via the
// /api/webhooks/stripe-wallet fulfilment, never the redirect).

import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { isActiveOrgAdmin } from '@/lib/org-admin'
import { getBillingPageData } from '@/lib/billing-page'
import { redirect } from 'next/navigation'
import { Card, Field, Stat } from '@/components/ui'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import { FULL } from '@/components/staff-form/parts'
import SettingsPage from '@/components/settings/SettingsPage'
import { InvoiceTable, PlanCard, UsageCard, WalletLedger } from '@/components/settings/BillingParts'
import AutoTopupForm from '@/components/settings/AutoTopupForm'
import WalletTopupButtons from '@/components/settings/WalletTopupButtons'
import { PLATFORM_TZ } from '@/lib/location-time'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function euro(cents) {
  return `€${((Number(cents) || 0) / 100).toFixed(2)}`
}

// Human date for a YYYY-MM-DD calendar string — noon-UTC anchor so the
// label can never slip a day in any rendering timezone.
function dateLabel(dateStr) {
  if (!dateStr) return '—'
  return new Intl.DateTimeFormat('en-IE', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${dateStr}T12:00:00Z`))
}

function dateTimeLabel(iso) {
  if (!iso) return '—'
  return new Intl.DateTimeFormat('en-IE', {
    day: 'numeric', month: 'short', timeZone: PLATFORM_TZ, // D5: the platform billing calendar (PLATFORM_TZ)
  }).format(new Date(iso))
}

const HEADING = 'text-base font-semibold text-un1t-text green:text-lg green:font-bold'

export default async function BillingSettingsPage({ searchParams }) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // C18 ORGROLE.1 (Richard, 1 Oct 2026) — organisation admins only: master or
  // an org_admin grant on the active organisation (GET /api/settings/billing's
  // rule). A studio owner is not an organisation admin.
  if (!isActiveOrgAdmin(user)) redirect('/settings')

  const orgId = user.activeOrganization?.id
  if (!orgId) redirect('/settings')

  // Stripe Checkout return leg (?topup=success|cancelled) — banner
  // only; the wallet credit lands via the webhook, so "success" is
  // worded as received-not-necessarily-credited-yet.
  const params = await searchParams
  const topupReturn = params?.topup === 'success' || params?.topup === 'cancelled' ? params.topup : null

  const db = createServerClient()
  const data = await getBillingPageData(db, orgId)

  return (
    <SettingsPage
      title="Billing & usage"
      context={`${user.activeOrganization?.name} · month starting ${dateLabel(data.month_start)}`}
    >
      {topupReturn === 'success' && (
        <p role="status" className="mb-5 rounded-lg bg-tone-mint p-3 text-sm text-tone-mint-ink">
          Payment received. The wallet credit and your VAT invoice email land as soon as Stripe
          confirms the payment (usually within a minute). Refresh to see the new balance.
        </p>
      )}
      {topupReturn === 'cancelled' && (
        <NoteStrip tone="apricot" className="mb-5">Top-up cancelled. Nothing was charged.</NoteStrip>
      )}

      {!data.pinned ? (
        // The quiet truth for every org today: nothing pinned, nothing billed.
        <Card>
          <p className="text-sm text-un1t-subtle">No platform plan: billing isn&apos;t active for this organisation.</p>
        </Card>
      ) : (
        <div className="space-y-8">
          {data.locations.map((loc) => (
            <section key={loc.location_id} className="space-y-4">
              <h2 className={HEADING}>{loc.location_name}</h2>
              <PlanCard plan={loc.plan} euro={euro} dateLabel={dateLabel} />
              <UsageCard meters={loc.meters} unread={loc.unread} />

              <FormSection title="Usage wallet">
                <Stat label="Balance" value={euro(loc.wallet.balance_cents)} danger={loc.wallet.balance_cents < 0} />
                <p className="max-w-prose text-sm text-un1t-subtle">
                  Credit expires {dateLabel(loc.wallet.expires_on)}. The wallet is a monthly usage budget
                  and unused credit doesn&apos;t roll over.
                  {loc.wallet.resets_note && <> {loc.wallet.resets_note}</>}
                </p>

                {loc.wallet.lapse_warning && (
                  <NoteStrip tone="apricot">
                    {euro(loc.wallet.balance_cents)} of credit expires on {dateLabel(loc.wallet.expires_on)}.
                    Unused wallet credit lapses at the end of the month.
                  </NoteStrip>
                )}

                <WalletLedger entries={loc.wallet.ledger} unread={loc.unread.ledger} euro={euro} dayLabel={dateTimeLabel} />

                <WalletTopupButtons locationId={loc.location_id} />

                <AutoTopupForm
                  locationId={loc.location_id}
                  initialEnabled={loc.wallet.auto_topup.enabled}
                  initialAmountCents={loc.wallet.auto_topup.amount_cents}
                  initialThresholdCents={loc.wallet.auto_topup.threshold_cents}
                />
              </FormSection>
            </section>
          ))}

          {/* Invoices — TU wallet top-up invoices (INTEG-C2b, last 24
              across the org, newest first). Subscription INV-nnnn
              invoices remain future work (Stripe-Billing track). */}
          <section className="space-y-3">
            <h2 className={HEADING}>Invoices</h2>
            <InvoiceTable invoices={data.invoices} euro={euro} dayLabel={dateTimeLabel} />
          </section>

          {/* Billing contact — STILL no storage columns (C2b shipped
              top-ups without them by design); fields stay disabled until
              the billing-contact/VAT-number columns land with the
              Stripe-Billing subscription track. */}
          <FormSection title="Billing contact">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field id="billing-email" label="Billing email">
                <input id="billing-email" type="email" disabled placeholder="—" className={FULL} />
              </Field>
              <Field id="billing-vat" label="VAT number">
                <input id="billing-vat" type="text" disabled placeholder="—" className={FULL} />
              </Field>
            </div>
            <p className="max-w-prose text-sm text-un1t-subtle">
              Coming soon: billing contact and VAT number details ship with subscription billing.
            </p>
          </FormSection>
        </div>
      )}
    </SettingsPage>
  )
}
