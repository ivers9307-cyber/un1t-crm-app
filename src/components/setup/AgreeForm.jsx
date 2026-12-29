'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui'
import { CARD_NOTE } from '../approvals/card-styles'
import { sendJson } from './send'
import { WIDE } from './parts'

export default function AgreeForm({ slug, versionId, words, nextHref }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  async function agree() {
    if (busy) return
    setBusy(true); setError(null)
    const r = await sendJson(`/api/policies/${encodeURIComponent(slug)}/agree`, { version_id: versionId })
    if (r.error) { setError(r.error); setBusy(false); return }
    router.push(nextHref)
    router.refresh()
  }
  return (
    <div className="mt-8 space-y-3 border-t border-un1t-border pt-6">
      <p className="text-base font-medium text-un1t-text">{words.statement}</p>
      {error && <p role="alert" className={CARD_NOTE.bad}>{error}</p>}
      <Button size="lg" className={WIDE} loading={busy} onClick={agree}>{words.button}</Button>
    </div>
  )
}
