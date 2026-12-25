'use client'

import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui'
import { TOUCH } from '@/components/contact/profile-ui'
import { reasonChips } from './review-status'
import { LIST_LIMIT, SOURCE_TYPE_LABEL, formatDateTime, rowAmount } from './invoice-format'
import { ReasonChips, StatusPill } from './StatusPill'

export default function InboxList({
  rows, loading, selectedId, onSelect, isBookkeeper,
  bulkSelection, onToggleSelect, onSelectAll, onClearSelection,
  capped = false, showLocation = false, failed = false,
}) {
  const allVisibleSelected = rows.length > 0 && rows.every((r) => bulkSelection.has(r.id))
  // INV-BULK.3 — live queue progress across the visible list.
  const queueProgress = rows.reduce(
    (acc, r) => {
      if (!r.analysis_queued_at) return acc
      acc.total++
      if (r.analysis_claimed_at) acc.analysing++
      else acc.queued++
      return acc
    },
    { total: 0, queued: 0, analysing: 0 },
  )
  // Keep the open row in view when it changes (J and K, send and next).
  const activeRef = useRef(null)
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [selectedId])
  return (
    // ONESCREEN.1 — on xl the list fills the workspace height and scrolls
    // inside it; below xl it keeps a 70vh cap above the stacked detail.
    // Between lg and xl the list sits beside a taller, stacked detail: it keeps
    // its own height (self-start) so its box never stretches into a blank half.
    <aside aria-label="Invoices" className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-un1t-border bg-un1t-bg lg:self-start xl:min-h-0 xl:self-auto">
      <header className="flex min-h-[44px] items-center justify-between gap-2 border-b border-un1t-border py-1 pl-3 pr-1 text-sm">
        <span className="tabular-nums text-un1t-subtle">
          {loading ? 'Loading…' : failed ? 'Not loaded' : `${rows.length} ${rows.length === 1 ? 'item' : 'items'}`}
          {queueProgress.total > 0 && (
            <span className="text-un1t-text">
              {' · '}{queueProgress.analysing > 0 ? `reading ${queueProgress.analysing}, ` : ''}
              {queueProgress.queued} waiting
            </span>
          )}
        </span>
        {isBookkeeper && rows.length > 0 && (
          <Button variant="ghost" size="sm" className={TOUCH} onClick={allVisibleSelected ? onClearSelection : onSelectAll}>
            {allVisibleSelected ? 'Clear selection' : 'Select all'}
          </Button>
        )}
      </header>
      <ul className="max-h-[70vh] divide-y divide-un1t-border overflow-y-auto xl:max-h-none xl:min-h-0 xl:flex-1">
        {rows.length === 0 && !loading && (
          <li className="p-4 text-sm text-un1t-subtle">{failed ? 'The invoices could not be loaded.' : 'Nothing here.'}</li>
        )}
        {capped && !loading && (
          <li className="bg-tone-apricot px-3 py-2 text-sm text-tone-apricot-ink">
            Showing the newest {LIST_LIMIT}. Older ones appear as these are cleared, or pick one studio.
          </li>
        )}
        {rows.map((r) => {
          const active = r.id === selectedId
          const checked = bulkSelection.has(r.id)
          const amount = rowAmount(r)
          const name = r.extracted_fields?.supplier_name || r.sender_email || '(no sender)'
          return (
            <li key={r.id} ref={active ? activeRef : null} className={`flex items-stretch ${active ? 'bg-un1t-selected' : checked ? 'bg-un1t-control' : ''}`}>
              {isBookkeeper && (
                <label className="flex w-11 shrink-0 cursor-pointer items-center justify-center">
                  <input
                    type="checkbox"
                    aria-label={`Select ${name}`}
                    checked={checked}
                    onChange={() => onToggleSelect(r.id)}
                    className="h-4 w-4 accent-un1t-accent"
                  />
                </label>
              )}
              {/* Who and how much, what it is, then what it needs. */}
              <button
                type="button"
                onClick={() => onSelect(r.id)}
                aria-current={active ? 'true' : undefined}
                className={`min-w-0 flex-1 py-2.5 pr-3 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-un1t-accent ${isBookkeeper ? '' : 'pl-3'} ${active ? '' : 'hover:bg-un1t-control'}`}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate font-semibold text-un1t-text">{name}</span>
                  {amount && <span className="shrink-0 font-semibold tabular-nums text-un1t-text">{amount}</span>}
                </span>
                <span className="mt-0.5 block truncate text-un1t-subtle">
                  {SOURCE_TYPE_LABEL[r.source_type] || r.source_type} · {formatDateTime(r.received_at)}
                  {showLocation && r.location?.name ? ` · ${r.location.name}` : ''}
                </span>
                <span className="mt-1 flex flex-wrap items-center gap-1">
                  <ReasonChips row={r} />
                  {reasonChips(r).length === 0 && (
                    <StatusPill status={r.status} stage={r.rejected_stage} queuedAt={r.analysis_queued_at} claimedAt={r.analysis_claimed_at} />
                  )}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </aside>
  )
}
