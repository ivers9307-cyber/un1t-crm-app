'use client'

// HIREFEE.1 — the host's saved card on the Billing page: brand, last four and
// expiry, and Add / Replace with Stripe's Payment Element plus the consent
// tick box. Saving a card is the consent; the box starts unticked and Save is
// disabled until it is ticked. Props are plain data (no functions) from the
// server page. Under view-as every control is disabled and no write route is
// called: the routes refuse a staff member anyway.

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import HostStripeElement from './HostStripeElement'
import { HOST_BTN, HOST_BTN_PRIMARY, HOST_EYEBROW, HOST_HINT, HOST_NOTICE, HOST_NOTICE_TONE, HOST_PANEL } from './host-ui'
import { cardBrandLabel, cardExpiry, formatBillingMoney } from './host-billing-format'

export const VIEW_ONLY_NOTE = 'Viewing as host: billing is read-only'

/**
 * The standing consent a host gives when a card is kept for the venue hire
 * fee. One wording for both places a card is saved: Add / Replace card here,
 * and "Save this card" on Pay now (HostHireFeeList, HIREFEE.2).
 */
export function HireConsentText({ orgName, feeCents, currency }) {
  const fee = formatBillingMoney(feeCents, currency)
  return (
    <>I authorise {orgName} to charge this card the venue hire fee{feeCents > 0 ? `, currently ${fee},` : ''} two days before each event I host at its studios.</>
  )
}

export default function HostBillingCard({ billing, orgName, viewOnly }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [clientSecret, setClientSecret] = useState(null)
  const [stripeBits, setStripeBits] = useState(null)
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  // Once Stripe has confirmed the SetupIntent it cannot be confirmed again: a retry of a failed save re-posts this id only.
  const confirmedRef = useRef(null)
  const card = billing.card

  async function openForm() {
    if (viewOnly || busy) return
    setBusy(true); setError(null)
    try {
      const res = await fetch('/api/host/billing/setup-intent', { method: 'POST' })
      const body = await res.json().catch(() => null)
      if (!res.ok || !body?.data?.clientSecret) throw new Error('setup')
      setClientSecret(body.data.clientSecret)
      setOpen(true)
    } catch {
      setError('Could not start adding a card. Try again in a moment.')
    } finally {
      setBusy(false)
    }
  }

  function closeForm() {
    confirmedRef.current = null
    setOpen(false); setClientSecret(null); setStripeBits(null); setConsent(false); setError(null)
  }

  async function save() {
    if (viewOnly || busy || !consent || !stripeBits) return
    setBusy(true); setError(null)
    try {
      if (!confirmedRef.current) {
        const { stripe, elements } = stripeBits
        const result = await stripe.confirmSetup({ elements, redirect: 'if_required' })
        if (result.error) { setError(result.error.message || 'The card could not be saved.'); return }
        confirmedRef.current = result.setupIntent.id
      }
      const res = await fetch('/api/host/billing/card', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ setup_intent_id: confirmedRef.current, consent: true }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) { setError(body?.error || 'The card could not be saved. Try again.'); return }
      closeForm()
      router.refresh()
    } catch {
      setError('The card could not be saved. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="mt-8">
      <h2 className={`${HOST_EYEBROW} mb-3`}>Card on file</h2>
      <div className={HOST_PANEL}>
        {!billing.publishable_key_present ? (
          <p className={HOST_HINT}>Card payments are not set up yet</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              {card ? (
                <p className="text-sm text-host-text">
                  <span className="font-medium">{cardBrandLabel(card.brand)}</span> ···· {card.last4}
                  <span className="ml-3 text-host-hint">exp {cardExpiry(card.exp_month, card.exp_year)}</span>
                </p>
              ) : (
                <p className="text-sm text-host-hint">No card on file</p>
              )}
              {!open && (
                <button type="button" className={card ? HOST_BTN : HOST_BTN_PRIMARY} disabled={viewOnly || busy} onClick={openForm}>
                  {card ? 'Replace card' : 'Add a card'}
                </button>
              )}
            </div>

            {open && clientSecret && (
              <div className="mt-4 space-y-4">
                <HostStripeElement clientSecret={clientSecret} onReady={setStripeBits} />
                <label className="flex items-start gap-2 text-sm text-host-text">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={consent}
                    disabled={viewOnly || busy}
                    onChange={(e) => setConsent(e.target.checked)}
                  />
                  <span>
                    <HireConsentText orgName={orgName} feeCents={billing.fee_cents} currency={billing.currency} />
                  </span>
                </label>
                <div className="flex gap-2">
                  <button type="button" className={HOST_BTN_PRIMARY} disabled={viewOnly || busy || !consent || !stripeBits} onClick={save}>
                    Save card
                  </button>
                  <button type="button" className={HOST_BTN} disabled={busy} onClick={closeForm}>Cancel</button>
                </div>
              </div>
            )}
            {error && <div role="alert" className={`${HOST_NOTICE} ${HOST_NOTICE_TONE.bad} mt-3`}>{error}</div>}
            {viewOnly && <p className={`${HOST_HINT} mt-3`}>{VIEW_ONLY_NOTE}</p>}
          </>
        )}
      </div>
    </section>
  )
}
