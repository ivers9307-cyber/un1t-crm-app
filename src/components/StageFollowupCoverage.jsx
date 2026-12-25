'use client'

// PIPEBUILD.1f — which stages of the active board have a live follow-up.
// A stage nobody follows up is invisible on the board, so the strip says so.
// Decoration: a failed read renders nothing (and logs once), never a banner.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Tag } from '@/components/ui'
import { TEXT_LINK } from './field-classes'

export default function StageFollowupCoverage({ locationId, pipelineId, canEditSequences = false }) {
  const [stages, setStages] = useState(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch(`/api/locations/${locationId}/stage-coverage`, { cache: 'no-store' })
        if (!res.ok) throw new Error(`stage coverage ${res.status}`)
        const body = await res.json()
        const board = (body?.data?.boards || []).find((b) => b.id === pipelineId)
        if (!cancelled) setStages(board ? board.stages.filter((s) => !s.isPile) : [])
      } catch (err) {
        console.error('stage coverage read failed', err?.message)
        if (!cancelled) setStages(null)
      }
    })()
    return () => { cancelled = true }
  }, [locationId, pipelineId])

  if (!stages || stages.length === 0) return null
  const anyMissing = stages.some((s) => (s.followups || []).length === 0)

  return (
    <div className="-mx-4 mb-4 flex items-center gap-2 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
      <span className="shrink-0 text-sm font-semibold text-un1t-text">Follow-ups by stage</span>
      {stages.map((s) => {
        const f = s.followups || []
        return f.length > 0 ? (
          <Tag key={s.id} tone="mint" title={f.map((x) => x.name).join(', ')}>
            {`${s.name}: ${f.length} follow-up${f.length === 1 ? '' : 's'}`}
          </Tag>
        ) : (
          <Tag key={s.id} tone="apricot">{`${s.name}: no follow-up`}</Tag>
        )
      })}
      {anyMissing && canEditSequences && (
        <Link href="/automations" className={`${TEXT_LINK} inline-flex min-h-[44px] shrink-0 items-center text-sm md:min-h-0`}>Build one</Link>
      )}
    </div>
  )
}
