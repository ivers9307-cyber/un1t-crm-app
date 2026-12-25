'use client'

// Owner/master-side "Resend email" affordance on the contract detail
// page — POSTs to /api/contracts/[id]/resend. Unlike Revoke this
// never mutates the contract row (a pure notification replay) so it
// skips the confirmation step and router.refresh(); a failed resend
// email surfaces inline exactly like the original issue-time warning
// (see ContractIssueWarningBanner) instead of vanishing silently.

import { useState } from 'react'
import { Button } from '@/components/ui'
import { CARD_NOTE } from './approvals/card-styles'
import { TOUCH } from './contracts/look'

export default function ContractResendButton({ contractId }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null) // { warning: string|null } once sent

  async function handleResend() {
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      const res = await fetch(`/api/contracts/${contractId}/resend`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`)
      setResult({ warning: json.warning || null })
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Button size="sm" variant="secondary" className={TOUCH} disabled={busy} onClick={handleResend}>{busy ? 'Sending…' : 'Resend email'}</Button>
      {error && <p role="alert" className={`w-full ${CARD_NOTE.bad}`}>{error}</p>}
      {result && !result.warning && <p role="status" className={`w-full ${CARD_NOTE.ok}`}>Email resent.</p>}
      {result?.warning && <p role="status" className={`w-full ${CARD_NOTE.warn}`}>{result.warning}</p>}
    </>
  )
}
