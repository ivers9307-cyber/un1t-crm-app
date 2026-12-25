'use client'

import { INPUT } from '@/components/field-classes'

// PAGES.1 — which studio the preview shows. An all-studios page lists its
// switched-on studios (one with no public path cannot be previewed: listed,
// disabled) after "Choose on page" (the page's own picker); a one-studio page
// names its studio.
export default function PreviewStudioBar({ page, studios, value, onChange }) {
  const rows = Array.isArray(studios) ? studios : []
  if (page.scope !== 'all') {
    const one = rows.find((s) => s.location_id === page.primary_location_id)
    return (
      <div className="border-b border-un1t-border bg-un1t-surface px-3 py-2 text-sm text-un1t-subtle">
        <span>Previewing:</span> <span className="font-medium text-un1t-text">{one?.name || 'this studio'}</span>
      </div>
    )
  }
  return (
    <div className="flex items-center gap-2 border-b border-un1t-border bg-un1t-surface px-3 py-2 text-sm text-un1t-subtle">
      <span>Previewing:</span>
      <select
        aria-label="Preview studio"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${INPUT} py-1`}
      >
        <option value="">Choose on page</option>
        {rows.filter((s) => s.enabled).map((s) => (
          s.public_path
            ? <option key={s.location_id} value={s.public_path}>{s.name || s.public_path}</option>
            : <option key={s.location_id} value="" disabled>{`${s.name || 'Studio'} (no public path)`}</option>
        ))}
      </select>
    </div>
  )
}
