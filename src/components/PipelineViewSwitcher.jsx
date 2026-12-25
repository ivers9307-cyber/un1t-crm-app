'use client'

// FUNNEL.1 — tab switcher above the Kanban.
//
// PIPELINES.6 — two rows, both driven by the URL:
//
//   Board row — one tab per row in `pipelines` (the location's enabled boards,
//     in display_order), writing ?pipeline=<key>. It renders ONLY when the
//     location has more than one board: a tab bar with a single tab is noise,
//     and today every location has exactly one enabled board (Stillorgan's
//     Returning is parked, and CCF Autos / SourceIt / Test Studio are disabled
//     entirely). The multi-board path is live code, just unexercised.
//
//   View row — the original Funnel / Off funnel toggle, rendered only for a
//     DERIVED board. A manual board has nothing off funnel: a human decides
//     where each card sits, so every column is one view.
//
// Switching board DELETES ?view. A view belongs to a board — carrying
// `dormant` onto a board that has no dormant column would land the operator on
// an empty screen with a tab lit up that the new board never offered.
//
// NOTE: the view param value stays `dormant` (operators have bookmarked it,
// and page.js branches on it) — only the visible labels ever changed.
//
// Counts come from server-side count(*) heads — they reflect the total in each
// pile, not just what's rendered.

import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import { Layers, Archive } from 'lucide-react'
import { tabClasses } from '@/components/ui/styles'
import { chipClasses } from './field-classes'

const VIEWS = [
  { id: 'active',  label: 'Funnel',     Icon: Layers },
  { id: 'dormant', label: 'Off funnel', Icon: Archive },
]

export default function PipelineViewSwitcher({
  pipelines = [],
  activePipelineKey = null,
  isManual = false,
  // PIPE3.9 — a DERIVED board with no off-funnel stages (the €39 Trial and
  // Programmes boards share the acquisition board's piles) has one view too.
  hasDormant = true,
  view,
  activeCount,
  dormantCount,
}) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()

  function push(next) {
    const qs = next.toString()
    router.push(qs ? `${pathname}?${qs}` : pathname)
  }

  function goBoard(key) {
    if (key === activePipelineKey) return
    const next = new URLSearchParams(params?.toString() || '')
    next.set('pipeline', key)
    // A view never travels between boards.
    next.delete('view')
    push(next)
  }

  function goView(target) {
    if (target === view) return
    const next = new URLSearchParams(params?.toString() || '')
    if (target === 'active') next.delete('view')
    else next.set('view', target)
    push(next)
  }

  const counts = { active: activeCount, dormant: dormantCount }

  return (
    <>
      {pipelines.length > 1 && (
        <div role="group" aria-label="Boards" className="flex w-full items-center gap-1 overflow-x-auto border-b border-un1t-border pb-2">
          {pipelines.map((p) => {
            const on = p.key === activePipelineKey
            return (
              <button
                key={p.key}
                type="button"
                aria-current={on ? 'page' : undefined}
                onClick={() => goBoard(p.key)}
                className={`${tabClasses({ active: on })} !flex-none`}
              >
                {p.name}
              </button>
            )
          })}
        </div>
      )}

      {!isManual && hasDormant && (
        <div role="group" aria-label="Part of the board" className="flex items-center gap-1.5">
          {VIEWS.map(({ id, label, Icon }) => {
            const on = view === id
            const count = counts[id] ?? 0
            return (
              <button
                key={id}
                type="button"
                aria-current={on ? 'page' : undefined}
                onClick={() => goView(id)}
                className={chipClasses(on)}
              >
                <Icon size={16} aria-hidden="true" />
                {label}
                <span className="font-semibold tabular-nums">{count.toLocaleString()}</span>
              </button>
            )
          })}
        </div>
      )}
    </>
  )
}
