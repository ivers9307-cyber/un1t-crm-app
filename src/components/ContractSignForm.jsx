'use client'

// Recipient-side signing form. Renders the contract body (frozen
// at issue time), shows the issuer's countersignature, and gives
// the recipient a typed-name signature box + decline option.
//
// On sign:
//   POST /api/contracts/[id]/sign { signature_value, signature_method: 'typed' }
//   → server stamps signed_at + IP + UA, flips status, fires the
//     two confirmation emails. We refresh on success so the
//     status flips on this page too.
//
// On decline:
//   POST /api/contracts/[id]/decline { declined_reason }

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check } from 'lucide-react'
import { Button, Field } from '@/components/ui'
import FormSection from './FormSection'
import { INPUT } from './field-classes'
import { CARD_NOTE } from './approvals/card-styles'
import { FORM_ACTIONS } from './contracts/look'

// W1.S2 — `issuerLabel` is the contract's frozen contracting entity
// (contractCountersignatureLabel on the page), never a literal.
export default function ContractSignForm({ contract, recipientName, impersonating = false, issuerLabel = '' }) {
  const router = useRouter()
  const [signature, setSignature] = useState(recipientName || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [showDecline, setShowDecline] = useState(false)
  const [declineReason, setDeclineReason] = useState('')

  // CONTRACTS-SIGN.1 — a legal signature must be the recipient's OWN act, so
  // the form is inert while viewing as another user (a master "View as" or a
  // support session). The /sign route enforces this server-side too (403);
  // this just avoids presenting a signature box that would fail.
  if (impersonating) {
    return (
      <div className="print:hidden">
        <FormSection title="Signing is disabled here">
          <p className="max-w-prose text-sm text-un1t-subtle">
            You&apos;re viewing as {recipientName || 'this user'}. A contract can only be signed by the
            recipient signed in as themselves, so the signature box is hidden.
          </p>
        </FormSection>
      </div>
    )
  }

  async function handleSign() {
    if (!signature.trim()) {
      setError('Please type your full name to sign.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/contracts/${contract.id}/sign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          signature_value: signature.trim(),
          signature_method: 'typed',
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`)
      router.refresh()
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  async function handleDecline() {
    if (!declineReason.trim()) {
      setError('Please tell us why you\'re declining.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/contracts/${contract.id}/decline`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ declined_reason: declineReason.trim() }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`)
      router.refresh()
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  if (showDecline) {
    return (
      <div className="print:hidden">
        <FormSection
          title="Decline this contract"
          hint={<>Let {issuerLabel || 'the issuer'} know why you&apos;re declining. They&apos;ll be notified by email.</>}
        >
          <Field id="contract-decline-reason" label="Reason" required>
            {(p) => (
              <textarea
                {...p}
                rows={3}
                value={declineReason}
                onChange={(e) => setDeclineReason(e.target.value)}
                placeholder="Reason (required)…"
                className={`w-full ${INPUT}`}
              />
            )}
          </Field>
          {error && <p role="alert" className={CARD_NOTE.bad}>{error}</p>}
          <div className={`justify-end ${FORM_ACTIONS}`}>
            <Button variant="secondary" onClick={() => { setShowDecline(false); setError(null) }}>Cancel</Button>
            <Button variant="danger" disabled={busy} onClick={handleDecline}>{busy ? 'Sending…' : 'Decline contract'}</Button>
          </div>
        </FormSection>
      </div>
    )
  }

  return (
    <div className="print:hidden">
      <FormSection title="Your signature" hint="Type your full name as it appears on the contract. By signing, you agree to the terms above.">
        <Field id="contract-signature" label="Your full name" required>
          {(p) => (
            <input
              {...p}
              type="text"
              value={signature}
              onChange={(e) => setSignature(e.target.value)}
              placeholder="Your full name"
              className={`w-full font-serif !text-xl italic ${INPUT}`}
              style={{ fontFamily: 'Georgia, serif' }}
            />
          )}
        </Field>
        {error && <p role="alert" className={CARD_NOTE.bad}>{error}</p>}
        <p className="max-w-prose text-sm text-un1t-subtle">
          We record the time, your IP address, and browser to verify the signature for legal purposes (eIDAS Article 25).
        </p>
        <div className={`justify-end ${FORM_ACTIONS}`}>
          <Button variant="secondary" className="!text-un1t-danger" onClick={() => setShowDecline(true)}>Decline</Button>
          <Button icon={Check} disabled={busy || !signature.trim()} onClick={handleSign}>{busy ? 'Signing…' : 'Sign contract'}</Button>
        </div>
      </FormSection>
    </div>
  )
}
