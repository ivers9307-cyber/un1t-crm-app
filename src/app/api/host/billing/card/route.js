// POST /api/host/billing/card — HIREFEE.1
//
// Body: { setup_intent_id, consent: true }
//
// Saves the card from a finished SetupIntent with the host's standing consent
// to be charged the venue hire fee. The server asks Stripe (readSetupIntentCard)
// that the SetupIntent succeeded, belongs to THIS host's customer and holds a
// card; only then are the card's display fields and the consent (time,
// HIRE_CONSENT_VERSION, the signed-in host user) written to the host's own
// row by writeHostCard. A new card always takes a new consent. Nothing else changes: no fee
// row is touched and nothing is charged (the host presses Pay now for an
// outstanding fee). HIREFEE.2: after the write, the card it replaced is
// detached at Stripe (detachReplacedCard, best effort).
//
// 200 { success, data: { card, consent_at } }; 400 a bad body or no consent;
// 401 not a host; 403 view_only (consent belongs to a real host user);
// 409 the SetupIntent is not this host's succeeded card.
import { NextResponse } from 'next/server'
import { withHostAuth } from '@/lib/with-host-auth'
import { validateBody } from '@/lib/validate'
import { hostHireCardSchema } from '@/lib/schemas'
import { readHostStripeRow, writeHostCard } from '@/lib/host-billing'
import { readSetupIntentCard, detachReplacedCard } from '@/lib/host-hire-stripe'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const notVerified = () => NextResponse.json(
  { success: false, code: 'card_not_verified', error: 'The card could not be verified. Try adding it again.' },
  { status: 409 },
)

export const POST = withHostAuth(async ({ session, host, db, request }) => {
  if (session.impersonatedBy) return NextResponse.json({ success: false, error: 'view_only' }, { status: 403 })

  const validation = await validateBody(request, hostHireCardSchema)
  if (!validation.ok) return validation.response
  const body = validation.data

  const row = await readHostStripeRow(db, host.id)
  if (!row) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
  if (!row.stripe_customer_id) return notVerified()

  let card
  try {
    card = await readSetupIntentCard(body.setup_intent_id, row.stripe_customer_id)
  } catch (err) {
    // An id Stripe does not know: no card to save. Anything else is a 500.
    if (/** @type {any} */ (err)?.type === 'StripeInvalidRequestError') return notVerified()
    throw err
  }
  if (!card) return notVerified()

  const saved = await writeHostCard(db, host.id, card, session.authUserId)
  if (!saved) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
  const consentAt = saved.consentAt
  // HIREFEE.2 — the replaced card is detached at Stripe now that the row no
  // longer holds it. Best effort: never fails the save.
  await detachReplacedCard(db, { hostId: host.id, oldPaymentMethodId: row.hire_payment_method_id, newPaymentMethodId: card.paymentMethodId })

  return NextResponse.json({
    success: true,
    data: {
      card: { brand: card.brand, last4: card.last4, exp_month: card.expMonth, exp_year: card.expYear },
      consent_at: consentAt,
    },
  })
})
