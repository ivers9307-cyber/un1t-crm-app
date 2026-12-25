'use client'

// CONTRACTS-PDF.2 — the download control for a SIGNED contract with no
// stored PDF (signed before CONTRACTS-PDF.1, or the sign-time render
// degraded to a warning). Shows GET /api/contracts/[id]/pdf's own 409
// message in place of the Download PDF link and, for a master or an
// organisation admin of the contract's org, a Generate PDF button that
// POSTs the same path. On success the page refreshes, so the server
// component re-reads signed_pdf_path and swaps this control for the link.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui'
import { CARD_NOTE } from './approvals/card-styles'
import { TOUCH } from './contracts/look'
import { CONTRACT_PDF_MISSING_MESSAGE } from '@/lib/contract-gates'

export default function ContractPdfGenerateButton({ contractId, canGenerate = false }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(false)

  async function handleGenerate() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/contracts/${contractId}/pdf`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`)
      setDone(true)
      router.refresh()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex w-full flex-col gap-2">
      <div className={`flex flex-wrap items-center gap-x-4 gap-y-2 ${CARD_NOTE.warn}`}>
        <span className="min-w-0 flex-[1_1_240px]">{CONTRACT_PDF_MISSING_MESSAGE}</span>
        {canGenerate && !done && (
          <Button size="sm" variant="secondary" className={TOUCH} disabled={busy} onClick={handleGenerate}>{busy ? 'Generating…' : 'Generate PDF'}</Button>
        )}
      </div>
      {done && <p role="status" className={CARD_NOTE.ok}>PDF generated. The download link is ready.</p>}
      {error && <p role="alert" className={CARD_NOTE.bad}>{error}</p>}
    </div>
  )
}
