'use client'

// GLOFOX3.6 — tab wrapper around the existing GlofoxImportClient
// (pull/re-sync) + the new GlofoxPushReviewTab (push events needing
// review). Lives client-side so we can switch tabs without a server
// round-trip; the underlying components own their own data fetching.
//
// The tab indicator on the Review tab shows the outstanding count
// fetched on mount + after each retry/dismiss action. Counter
// auto-refreshes lazily — operators bouncing between tabs see fresh
// numbers without hammering the API.

import { useEffect, useState, useCallback } from 'react'
import { chipClasses } from './field-classes'
import GlofoxImportClient from './GlofoxImportClient'
import GlofoxPushReviewTab from './GlofoxPushReviewTab'
import GlofoxInvoiceBackfillTab from './GlofoxInvoiceBackfillTab'
import PipelineReclassifyTab from './PipelineReclassifyTab'

const TABS = [
  { id: 'import', label: 'Import' },
  { id: 'review', label: 'Review' },
  { id: 'invoices', label: 'Invoice backfill' },
  { id: 'reclassify', label: 'Re-classify' },
]

export default function GlofoxAdminTabs(props) {
  const [active, setActive] = useState('import')
  const [reviewCount, setReviewCount] = useState(null)

  const refreshCount = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/glofox-push-events?limit=200')
      const j = await r.json()
      if (j.success !== false) setReviewCount(j.count ?? (j.events?.length || 0))
    } catch {
      // Silent — count is decorative; absence just hides the badge.
    }
  }, [])

  useEffect(() => { refreshCount() }, [refreshCount])
  // Re-fetch count when the operator switches BACK to import — that
  // implies they just acted in Review and we want the badge fresh.
  useEffect(() => {
    if (active === 'import') refreshCount()
  }, [active, refreshCount])

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Glofox sync tools">
        {TABS.map(({ id, label }) => {
          const on = active === id
          const showBadge = id === 'review' && reviewCount > 0
          return (
            <button key={id} type="button" aria-pressed={on} onClick={() => setActive(id)} className={chipClasses(on)}>
              {label}
              {showBadge && <span className="font-semibold tabular-nums">{reviewCount}</span>}
            </button>
          )
        })}
      </div>

      {active === 'import'     && <GlofoxImportClient {...props} />}
      {active === 'review'     && <GlofoxPushReviewTab />}
      {active === 'invoices'   && <GlofoxInvoiceBackfillTab />}
      {active === 'reclassify' && <PipelineReclassifyTab locationId={props.activeLocationId} />}
    </div>
  )
}
