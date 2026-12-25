'use client'

// CONTRACTS-DRAFT.1 — owner/master actions on a draft contract:
//   - "Send now"       flips draft -> issued and fires the recipient's
//                       very first notification (POST .../send).
//   - "Discard draft"  revokes it silently — the recipient never knew
//                       it existed, so no email goes out (POST
//                       .../discard). Asked first.
// On success both refresh, so the page re-renders with the new status.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui'
import { useAsk } from './use-ask'
import { CARD_NOTE } from './approvals/card-styles'
import { TOUCH } from './contracts/look'

export default function ContractDraftActions({ contractId }) {
  const router = useRouter()
  const [busy, setBusy] = useState(null) // 'send' | 'discard' | null
  const [error, setError] = useState(null)
  const [ask, askDialog] = useAsk()

  async function handleSend() {
    setBusy('send')
    setError(null)
    try {
      const res = await fetch(`/api/contracts/${contractId}/send`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`)
      router.refresh()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(null)
    }
  }

  async function handleDiscard() {
    const ok = await ask({
      title: 'Discard this draft?',
      body: 'This cannot be undone.',
      confirmLabel: 'Discard draft',
      cancelLabel: 'Keep it',
      danger: true,
    })
    if (!ok) return
    setBusy('discard')
    setError(null)
    try {
      const res = await fetch(`/api/contracts/${contractId}/discard`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`)
      router.refresh()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <Button size="sm" className={TOUCH} disabled={!!busy} onClick={handleSend}>{busy === 'send' ? 'Sending…' : 'Send now'}</Button>
      <Button size="sm" variant="danger" className={TOUCH} disabled={!!busy} onClick={handleDiscard}>{busy === 'discard' ? 'Discarding…' : 'Discard draft'}</Button>
      {error && <p role="alert" className={`w-full ${CARD_NOTE.bad}`}>{error}</p>}
      {askDialog}
    </>
  )
}
