'use client'

// The unpublished-draft banner above the flow editor. Two states:
//   - draft masking a PUBLISHED graph → "production differs" + Discard draft
//     (DELETE the draft, refresh → the editor reopens what's actually live).
//     Without this a stale draft permanently masks the production automation.
//   - draft on a never-published sequence → plain draft label; there is no
//     production version to discard back to.
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui'
import { useAsk } from '@/components/use-ask'
import { SECTION } from './parts'

export default function DraftBanner({ sequenceId, isDraft, isPublished, writeSteps = [] }) {
  const router = useRouter()
  const [discarding, setDiscarding] = useState(false)
  const [error, setError] = useState(null)
  const [ask, askDialog] = useAsk()

  if (!isDraft) return null

  async function discard() {
    if (!(await ask({
      title: 'Discard this draft?',
      body: 'The editor will reopen the published version. Your unpublished changes are gone for good.',
      confirmLabel: 'Discard draft',
      cancelLabel: 'Keep it',
      danger: true,
    }))) return
    setDiscarding(true)
    setError(null)
    try {
      const res = await fetch(`/api/sequences/${sequenceId}/graph`, { method: 'DELETE' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed to discard draft')
      router.refresh() // re-resolve server-side: draft gone → published graph opens
    } catch (e) {
      setError(e.message)
      setDiscarding(false)
    }
  }

  return (
    <div className={`${SECTION} bg-tone-apricot text-sm text-tone-apricot-ink`}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-[1_1_300px] space-y-1">
          {isPublished
            ? <p className="font-semibold">Viewing draft: production differs. The live automation still runs the published version until you Publish.</p>
            : <p className="font-semibold">Unpublished draft. Review it, then Publish to make it live.</p>}
          {writeSteps.length > 0 && (
            <p>Heads up: this draft will also {writeSteps.join(', ')}. Double-check those steps are right.</p>
          )}
          {error && <p role="alert" className="font-semibold text-tone-rose-ink">{error}</p>}
        </div>
        {isPublished && (
          <Button variant="secondary" onClick={discard} disabled={discarding} className="max-md:h-11">
            {discarding ? 'Discarding…' : 'Discard draft'}
          </Button>
        )}
      </div>
      {askDialog}
    </div>
  )
}
