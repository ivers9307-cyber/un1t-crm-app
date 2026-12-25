'use client'

// SavedSegmentChips — the saved segments (contact_segments) a send can start
// from, as chips, plus the "Using saved segment …" line once one is applied.
// Shared by the quick composer and the full campaign editor (EDITORRESEND.1).
// `segments` is null while loading (nothing shown), [] when there are none.
import Link from 'next/link'
import { Bookmark } from 'lucide-react'
import { chipClasses } from '@/components/field-classes'

export default function SavedSegmentChips({ segments, appliedSegmentId, onApply, onClear }) {
  if (segments === null) return null
  const applied = segments.find((s) => s.id === appliedSegmentId) || null
  return (
    <div>
      {segments.length === 0 ? (
        <p className="text-sm text-un1t-subtle">
          No saved segments yet. Build a filter on{' '}
          <Link href="/contacts" className="underline hover:text-un1t-text">Contacts</Link>{' '}
          and save it there — it shows up here for every send.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 flex items-center gap-1 text-sm text-un1t-subtle">
            <Bookmark size={14} aria-hidden="true" /> Saved segments
          </span>
          {segments.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onApply(s)}
              title={s.description || 'Apply this saved segment'}
              aria-pressed={appliedSegmentId === s.id}
              className={`${chipClasses(appliedSegmentId === s.id)} max-w-full`}
            >
              <span className="truncate">{s.name}</span>
            </button>
          ))}
        </div>
      )}
      {applied && (
        <p className="mt-2 text-sm text-un1t-subtle flex flex-wrap items-center gap-1.5">
          <span>
            Using saved segment <b className="text-un1t-text">{applied.name}</b>. Editing the
            conditions below drops this — the segment itself is unchanged.
          </span>
          <button type="button" onClick={onClear} className="underline hover:text-un1t-text max-md:min-h-[44px]">
            Clear segment
          </button>
        </p>
      )}
    </div>
  )
}
