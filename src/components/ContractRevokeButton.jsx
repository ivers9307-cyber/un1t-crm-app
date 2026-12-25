'use client'

// Master/owner-side "Revoke" affordance on the contract detail
// page. A window asks for the reason, then POSTs to
// /api/contracts/[id]/revoke. Recipient gets an email about the
// withdrawal automatically.
//
// CONTRACTS-DRAFT.1 — optional `reissueAfter` prop turns this into
// the "Revoke & re-issue" variant: after a successful revoke it
// routes straight to the issue wizard prefilled from this contract
// instead of just refreshing the page. The detail page renders both
// a plain instance and a reissueAfter instance side by side rather
// than adding a second component.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button, Field, Modal } from '@/components/ui'
import { INPUT } from './field-classes'
import { CARD_NOTE } from './approvals/card-styles'
import { TOUCH } from './contracts/look'

export default function ContractRevokeButton({ contractId, reissueAfter, label = 'Revoke' }) {
  const router = useRouter()
  const [confirming, setConfirming] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  function close() {
    if (busy) return
    setConfirming(false)
    setReason('')
    setError(null)
  }

  async function handleRevoke() {
    if (!reason.trim()) {
      setError('Reason is required.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/contracts/${contractId}/revoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revoked_reason: reason.trim() }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`)
      if (reissueAfter) {
        router.push(`/contracts/issue?from=${reissueAfter}`)
      } else {
        router.refresh()
      }
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <>
      <Button size="sm" variant="secondary" className={`!text-un1t-danger ${TOUCH}`} onClick={() => setConfirming(true)}>{label}</Button>
      <Modal
        open={confirming}
        onClose={close}
        title={reissueAfter ? 'Revoke this contract and issue it again?' : 'Revoke this contract?'}
        dismissOnBackdrop={!reason.trim()}
        footer={(
          <>
            <Button variant="secondary" disabled={busy} onClick={close}>Cancel</Button>
            <Button variant="danger" disabled={busy} onClick={handleRevoke}>
              {busy ? 'Revoking…' : reissueAfter ? 'Revoke & re-issue' : 'Revoke contract'}
            </Button>
          </>
        )}
      >
        <div className="space-y-4">
          <p className="text-sm text-un1t-subtle">
            The recipient is told by email that it was withdrawn, with your reason.
            {reissueAfter && ' You then start a new contract with the same details filled in.'}
          </p>
          <Field id={`revoke-reason-${reissueAfter ? 'reissue' : 'only'}`} label="Reason" required>
            {(p) => <input {...p} type="text" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required)" className={`w-full ${INPUT}`} />}
          </Field>
          {error && <p role="alert" className={CARD_NOTE.bad}>{error}</p>}
        </div>
      </Modal>
    </>
  )
}
