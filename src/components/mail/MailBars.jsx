'use client'

// The Mail screen's bars: the folders row with New email, the notices under it,
// and the list's search and filter row. Display only; MailSurface owns every
// handler.

import { AlertCircle, Plus, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui'
import OwnerFilter from '@/components/inbox/OwnerFilter'
import { DENSITIES } from './mail-preferences'

export function MailToolbar({ onCompose, composeLoading, onRefresh, loading, className = 'flex', children }) {
  return (
    <div className={`${className} shrink-0 items-start gap-2 border-b border-un1t-border px-3 py-2 max-lg:flex-wrap`}>
      {children}
      <div className="flex shrink-0 items-center gap-2 max-lg:order-first max-lg:w-full max-lg:justify-between">
        <Button variant="secondary" size="sm" onClick={onRefresh} className="h-9 max-md:h-11">
          <RefreshCw size={15} className={loading ? 'animate-spin motion-reduce:animate-none' : undefined} aria-hidden="true" />
          Refresh
        </Button>
        <Button size="sm" icon={Plus} loading={composeLoading} onClick={onCompose} className="h-9 max-md:h-11">
          New email
        </Button>
      </div>
    </div>
  )
}

export function MailNotice({ children }) {
  if (!children) return null
  return (
    <p
      className="flex shrink-0 items-center gap-1.5 border-b border-un1t-border bg-tone-apricot px-4 py-2 text-sm text-tone-apricot-ink"
      role="status"
    >
      <AlertCircle size={15} className="shrink-0" aria-hidden="true" />
      {children}
    </p>
  )
}

export function MailListBar({ queryText, onQueryText, showOwner, ownerFilter, onOwnerFilter, density, onDensity }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-un1t-border px-3 py-2">
      <input
        type="search"
        role="searchbox"
        aria-label="Search mail"
        value={queryText}
        onChange={(e) => onQueryText(e.target.value)}
        placeholder="Search mail"
        className="h-9 min-w-[10rem] flex-1 rounded-lg border border-un1t-border bg-un1t-bg px-3 text-sm text-un1t-text placeholder:text-un1t-subtle focus:border-un1t-accent focus:outline-none max-md:h-11 max-md:basis-full max-md:text-base"
      />
      {showOwner && <OwnerFilter value={ownerFilter} onChange={onOwnerFilter} className="shrink-0" />}
      {/* Two buttons, not a select, so the current density is always visible. */}
      <div className="ml-auto flex shrink-0 overflow-hidden rounded-lg border border-un1t-border" role="group" aria-label="Row density">
        {DENSITIES.map(d => (
          <button
            key={d}
            type="button"
            onClick={() => onDensity(d)}
            aria-pressed={density === d}
            className={`px-2.5 py-1 text-xs font-medium transition-colors max-md:min-h-[44px] ${
              density === d ? 'bg-un1t-text text-un1t-bg green:bg-un1t-selected green:text-un1t-menu' : 'bg-un1t-bg text-un1t-subtle hover:text-un1t-text'
            }`}
          >
            {d === 'compact' ? 'Compact' : 'Comfortable'}
          </button>
        ))}
      </div>
    </div>
  )
}
