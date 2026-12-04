// DELETE /api/hosts/[id]/hire-card — HIREFEE.1
//
// Staff remove a host's saved venue hire card (a host can only replace it).
// Clears the card's display fields, hire_payment_method_id and the consent,
// so nothing more is charged until the host saves a card and consents again.
// The Stripe customer stays (a new card is saved to it) and no fee row is
// touched: the charge run already refuses a resumed attempt whose frozen card
// is no longer the host's card, and a fee coming due goes to outstanding with
// the "add a card" email. HIREFEE.2: after the write, the removed card is
// detached at Stripe (detachReplacedCard, best effort; a card a charge in
// progress has frozen is kept).
//
// Manager+ (ADMIN_ROLES on the active role); the host in the caller's
// organisation, else 404.
// 200 { success, data: { card: null, consent_at: null } }.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { loadHostForOrg } from '@/lib/hosts'
import { HIRE_FEE_STAFF_ROLES, activeOrgId } from '@/lib/host-hire-fee-staff'
import { detachReplacedCard } from '@/lib/host-hire-stripe'
import { logWarn } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const GATE = { permission: null, location: false, roles: [...HIRE_FEE_STAFF_ROLES], forbiddenMessage: 'Manager+ required' }

export const DELETE = withAuth(GATE, async ({ user, db, params }) => {
  const orgId = activeOrgId(user)
  if (!orgId) return NextResponse.json({ success: false, error: 'no_active_organization' }, { status: 400 })
  const host = await loadHostForOrg(db, params?.id, orgId)
  if (!host) return NextResponse.json({ success: false, error: 'Host not found' }, { status: 404 })

  // HIREFEE.2 — the card being removed, so it can be detached at Stripe after
  // the write. loadHostForOrg never carries the payment method id (its list
  // reaches a client component). A failed read only skips the detach.
  const { data: before, error: readError } = await db
    .from('event_hosts')
    .select('hire_payment_method_id')
    .eq('id', host.id)
    .eq('organization_id', orgId)
    .maybeSingle()
  if (readError) logWarn('host-hire-card', 'could not read the card being removed; it will not be detached', { hostId: host.id, code: readError.code ?? null })

  const { data, error } = await db
    .from('event_hosts')
    .update({
      hire_payment_method_id: null,
      hire_card_brand: null,
      hire_card_last4: null,
      hire_card_exp_month: null,
      hire_card_exp_year: null,
      hire_consent_at: null,
      hire_consent_version: null,
      hire_consent_by: null,
    })
    .eq('id', host.id)
    .eq('organization_id', orgId)
    .select('id')
  if (error) throw new Error(`host hire card: remove failed (${error.code ?? 'no code'})`)
  if (!data?.length) return NextResponse.json({ success: false, error: 'Host not found' }, { status: 404 })
  await detachReplacedCard(db, { hostId: host.id, oldPaymentMethodId: before?.hire_payment_method_id ?? null, newPaymentMethodId: null })
  return NextResponse.json({ success: true, data: { card: null, consent_at: null } })
})
