'use client'

import { useState, useMemo, useCallback } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { buttonClasses } from '@/components/ui/styles'
import DealCard from './DealCard'
import ContactDrawer from './contact/ContactDrawer'
import { adoptServerPage } from '@/lib/pipeline-board-columns'

// FUNNEL.1 — funnel taxonomy. Hexes match mig 350 stage rows.
// WAITLIST.1 — the waitlist_* rows are mig 597's manual board at Hatch Street.
// Without them every waitlist column draws the fallback grey, which reads as
// "unconfigured" on the one board where the columns are the whole product.
// PIPE3.9 — exported so pipeline-stage-maps.test.jsx can hold every board's
// slugs to a colour; the two claim boards' entries mirror their module rows.
export const stageColors = {
  new_lead:     '#3B82F6',
  rebook:       '#6366F1', // REBOOK.1 (Hatch only)
  first_class:  '#10B981',
  second_class: '#14B8A6',
  trial_done:   '#F59E0B',
  converted:    '#059669',
  member:       '#64748B',
  pack_member:  '#0891B2',
  classpass:    '#A855F7',
  gympass:      '#F97316',
  cold_lead:    '#52525B',
  dormant:      '#6B7280',
  waitlist_new_enquiry:    '#3B82F6',
  waitlist_no_answer:      '#F59E0B',
  waitlist_interested:     '#10B981',
  waitlist_not_interested: '#52525B',
  waitlist_converted:      '#059669',
  // PIPE3 — Stillorgan's €39 Trial board (shared/pipelines/paid-trial.js)
  paid_trial_new_lead:     '#3B82F6',
  paid_trial_first_class:  '#10B981',
  paid_trial_day_7:        '#8B5CF6',
  paid_trial_done:         '#F59E0B',
  paid_trial_converted:    '#059669',
  // PIPE3 — Stillorgan's Programmes board (shared/pipelines/programmes.js)
  programme_lead:          '#3B82F6',
  programme_first_class:   '#10B981',
  programme_converted:     '#059669',
}

// Cards with no upcoming class sort first — that's the follow-up list; a booked
// next class means the funnel is working on its own. Stable partition, so a
// lazily-loaded page appended to a column re-partitions the growing set cleanly.
// Unbooked people first (they need a call). HATCHCARD.2 — a un1t.online
// board's card carries its booking in `signals` (the Glofox field is always
// null there); a card with a signals key reads it from there, so null signals
// count as "no booking known". A Glofox card reads contacts.next_class_at as before.
const isBooked = (d) => ('signals' in d ? Boolean(d.signals?.next_class_at) : Boolean(d.contacts?.next_class_at))
function sortColumn(deals) {
  return [...deals].sort((a, b) => (isBooked(a) ? 1 : 0) - (isBooked(b) ? 1 : 0))
}

// FUNNEL.1 — a DERIVED board is read-only. Every column there is set by the
// classifier (webhook + nightly cron), so a manual drag would be silently
// overwritten by the next classify pass — showing the operator a move that
// walks back overnight is worse than offering no drag at all, which is why
// drag-drop was removed from this board in the first place.
//
// WAITLIST.3 — a MANUAL board is the exact opposite: the classifier never reads
// or writes a pipelines.mode='manual' board (mig 594's fence), so nothing
// derives its columns and dragging is the ONLY way a card moves. `manual` gates
// every drag handler below, and the same fence is enforced server-side by
// POST /api/deals/[id]/stage, which refuses a derived pipeline outright — the
// board never being draggable is the UI half of one guarantee, not the whole
// of it.
//
// FEAT-PIPELINE-LAZY.1 — the server ships only the first page per column plus a
// per-stage total count; each column lazily fetches more via /api/pipeline/deals
// so the client never receives all (≤10k) open deals at once.
// BOARDFILTER.1 — `filterQuery` is the board's search/stuck filter as a query
// string (boardFilterParams); Load more carries it so the next page continues
// the filtered column.

// A caller that passes no counts gets ONE shared object, not a new `{}` on
// every render: the board compares the page it is handed with the page it last
// adopted (below), and a fresh default each time would read as a new page on
// every render, for ever.
const NO_COUNTS = Object.freeze({})

export default function KanbanBoard({ initialStages, initialDeals, stageCounts = NO_COUNTS, view = 'active', filterQuery = '', manual = false, locationId, timezone = null, canTask = true }) {
  // The cards drawn per column: the server's page, plus the pages "Load more"
  // has added and, on a manual board, a drag not yet answered.
  const [columnDeals, setColumnDeals] = useState(() => adoptServerPage(null, null, { stages: initialStages, deals: initialDeals, counts: stageCounts }))

  // COLDMOVE.1 — THE BOARD FOLLOWS THE SERVER. The page hands this same
  // instance a fresh page of cards after every router.refresh() (the Cold
  // button, a task, "Log a contact", a drag) and every URL change that keeps
  // the key (the "Not contacted" filter, the contact panel). The columns used
  // to be seeded from the first page and never looked at again, so a lead
  // marked Cold was saved as Cold, the column's count dropped, and the card
  // stayed where it was until a reload (Richard, 10 Dec 2026: "they dont move
  // they are staying in place"; the audit log shows people pressing it twice).
  //
  // Adjusted during render (React's "adjust state when a prop changes"), not
  // in an effect, so no frame is painted with the old columns under the new
  // counts. Not a remount by key (BOARDKEY.1's tool for another board, view or
  // search): that would throw away the sideways scroll and the open contact
  // panel on every press. How a page is taken, and what happens to the pages
  // loaded with "Load more", is adoptServerPage's one rule.
  const [adopted, setAdopted] = useState({ stages: initialStages, deals: initialDeals, counts: stageCounts })
  if (adopted.deals !== initialDeals || adopted.counts !== stageCounts || adopted.stages !== initialStages) {
    const next = { stages: initialStages, deals: initialDeals, counts: stageCounts }
    setAdopted(next)
    setColumnDeals(adoptServerPage(columnDeals, adopted, next))
  }
  const [columnLoading, setColumnLoading] = useState({})

  // Drag state (manual boards only). dragDealId survives the drop because
  // Safari empties dataTransfer on some drop paths; the dataTransfer payload is
  // still set because Firefox refuses to start a drag without one.
  const [dragDealId, setDragDealId] = useState(null)
  const [dropStageId, setDropStageId] = useState(null)
  const [moveError, setMoveError] = useState(null)

  // DRAWER.5 — the contact slide-over is URL-driven (?contact=<id>) so
  // back-button, refresh and shared links all restore it. Open pushes a
  // history entry (back closes the drawer); ‹ ›-navigation and close
  // replace, so stepping through a column doesn't spam history.
  const router = useRouter()
  const searchParams = useSearchParams()
  const openContactId = searchParams.get('contact')

  const writeContactParam = useCallback((id, { push = false } = {}) => {
    const p = new URLSearchParams(searchParams.toString())
    if (id) p.set('contact', id)
    else p.delete('contact')
    const qs = p.toString()
    const url = qs ? `/pipeline?${qs}` : '/pipeline'
    if (push) router.push(url, { scroll: false })
    else router.replace(url, { scroll: false })
  }, [router, searchParams])

  const openContact = useCallback((id) => writeContactParam(id, { push: true }), [writeContactParam])
  const navigateContact = useCallback((id) => writeContactParam(id), [writeContactParam])
  const closeContact = useCallback(() => writeContactParam(null), [writeContactParam])

  // Lazily fetch the next page for one column and append it.
  const loadMore = useCallback(async (stageId) => {
    setColumnLoading((p) => ({ ...p, [stageId]: true }))
    try {
      const offset = (columnDeals[stageId] || []).length
      const res = await fetch(`/api/pipeline/deals?stage_id=${encodeURIComponent(stageId)}&offset=${offset}&view=${view}${filterQuery ? `&${filterQuery}` : ''}`)
      const json = await res.json()
      if (json.success) {
        setColumnDeals((p) => {
          const loaded = p[stageId] || []
          // COLDMOVE.1 — the column was redrawn from a fresh server page while
          // this request was out, so the page asked for at `offset` no longer
          // follows what is drawn: adding it would repeat or skip cards. Drop
          // it; "Load more" asks again from the right place.
          if (loaded.length !== offset) return p
          return { ...p, [stageId]: [...loaded, ...(json.deals || [])] }
        })
      }
    } catch {
      // best-effort — a failed page leaves the column as-is; the operator can retry.
    } finally {
      setColumnLoading((p) => ({ ...p, [stageId]: false }))
    }
  }, [columnDeals, view, filterQuery])

  // WAITLIST.3 — optimistic move, reconciled by router.refresh() (which
  // re-reads the server-side per-stage totals behind the column badges).
  //
  // ON FAILURE THE CARD GOES BACK. Leaving it in the new column would show the
  // operator a move the database never took — a card that reads "No Answer" to
  // everyone looking at the board while the row still says New Enquiry is worse
  // than one that visibly did not stick. The revert is paired with a plain
  // message: a card silently snapping back is indistinguishable from a fumbled
  // drag, and an operator who cannot tell the difference will assume it worked.
  //
  // Known limit, stated rather than hidden: "Load more" pages by the loaded
  // count, so a moved card can shift the target column's paging by one until
  // the next full load. It self-corrects on reload and never loses a row.
  const moveDeal = useCallback(async (dealId, toStageId) => {
    const from = Object.keys(columnDeals).find((sid) =>
      (columnDeals[sid] || []).some((d) => d.id === dealId))
    if (!from || from === toStageId) return

    const card = (columnDeals[from] || []).find((d) => d.id === dealId)
    if (!card) return

    setMoveError(null)
    setColumnDeals((p) => ({
      ...p,
      [from]: (p[from] || []).filter((d) => d.id !== dealId),
      [toStageId]: [card, ...(p[toStageId] || [])],
    }))

    try {
      const res = await fetch(`/api/deals/${encodeURIComponent(dealId)}/stage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ stage_id: toStageId }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'move failed')
      router.refresh()
    } catch {
      // COLDMOVE.1 — a fresh server page may have put the card back already
      // (it never left, as far as the server knows), so take it out of its old
      // column before putting it there: it is drawn once, not twice.
      setColumnDeals((p) => ({
        ...p,
        [toStageId]: (p[toStageId] || []).filter((d) => d.id !== dealId),
        [from]: [card, ...(p[from] || []).filter((d) => d.id !== dealId)],
      }))
      setMoveError('That move did not save. The card is back where it was, so try again.')
    }
  }, [columnDeals, router])

  // Ordered contact ids for the open contact's column (board render order), so
  // the drawer can step through it. Spans the loaded cards.
  const columnContactIds = useMemo(() => {
    if (!openContactId) return []
    for (const stage of initialStages) {
      const ids = sortColumn(columnDeals[stage.id] || []).map((d) => d.contacts?.id).filter(Boolean)
      if (ids.includes(openContactId)) return ids
    }
    return []
  }, [openContactId, initialStages, columnDeals])

  // HATCHCOLD.2 — the open contact's column slug, so the drawer's Cold label
  // follows this board rather than the contact's home studio.
  const openStageSlug = useMemo(() => {
    if (!openContactId) return null
    for (const stage of initialStages) {
      if ((columnDeals[stage.id] || []).some((d) => d.contacts?.id === openContactId)) return stage.slug ?? null
    }
    return null
  }, [openContactId, initialStages, columnDeals])

  return (
    <>
      {moveError && (
        <div role="status" className="mb-3 rounded-lg bg-tone-rose px-3 py-2 text-sm font-medium text-tone-rose-ink">
          {moveError}
        </div>
      )}
      <div className="flex min-h-[calc(100vh-14rem)] gap-3 overflow-x-auto pb-4">
        {initialStages.map((stage) => {
          const loaded = sortColumn(columnDeals[stage.id] || [])
          const total = stageCounts[stage.id] ?? loaded.length
          // PIPEBUILD.2d — the stage row's colour wins (prod rows equal this map for
          // every current slug); the map stays as the fallback for a row with none.
          const color = stage.color || stageColors[stage.slug] || '#6B7280'
          const hasMore = loaded.length < total
          const isDropTarget = manual && dropStageId === stage.id

          // Every handler is manual-only: on a derived board the column is an
          // inert div, exactly as it was before WAITLIST.3.
          const dropProps = manual ? {
            onDragOver: (e) => { e.preventDefault(); setDropStageId(stage.id) },
            onDragLeave: () => setDropStageId((s) => (s === stage.id ? null : s)),
            onDrop: (e) => {
              e.preventDefault()
              const id = dragDealId || e.dataTransfer.getData('text/plain')
              setDropStageId(null)
              setDragDealId(null)
              if (id) moveDeal(id, stage.id)
            },
          } : {}

          return (
            <div
              key={stage.id}
              {...dropProps}
              className={`w-72 max-w-[85vw] shrink-0 rounded-2xl bg-un1t-surface p-2.5 transition-shadow ${
                isDropTarget ? 'ring-2 ring-inset ring-un1t-accent' : ''
              }`}
            >
              {/* Stage Header — badge is the server-side total, not the loaded count. */}
              <div
                className="mb-2.5 flex items-center gap-2 rounded-[10px] px-3 py-2"
                style={{ background: `color-mix(in srgb, ${color} 14%, transparent)` }}
              >
                <div className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                <h2 className="min-w-0 truncate text-sm font-semibold text-un1t-text" title={stage.name}>{stage.name}</h2>
                <span className="ml-auto text-sm font-semibold tabular-nums text-un1t-text">
                  {total}
                </span>
              </div>

              {/* Deal Cards — only the loaded pages are mounted; "Load more" fetches
                  the next page from /api/pipeline/deals and appends it. On a manual
                  board each card sits in a draggable host, which is where the React
                  key lives (it moved off DealCard with the wrapper). */}
              <div className="min-h-[100px]">
                {loaded.map((deal) => (
                  <div
                    key={deal.id}
                    draggable={manual}
                    onDragStart={manual ? (e) => {
                      setDragDealId(deal.id)
                      setMoveError(null)
                      // Firefox will not start a drag without a payload; Safari
                      // sometimes drops it again, which is why dragDealId exists.
                      e.dataTransfer.setData('text/plain', deal.id)
                      e.dataTransfer.effectAllowed = 'move'
                    } : undefined}
                    onDragEnd={manual ? () => { setDragDealId(null); setDropStageId(null) } : undefined}
                    className={manual ? 'cursor-grab active:cursor-grabbing' : undefined}
                  >
                    <DealCard deal={deal} locationId={locationId} timezone={timezone} stageName={stage.name} stageSlug={stage.slug} onOpenContact={openContact} manual={manual} canTask={canTask} />
                  </div>
                ))}
                {loaded.length === 0 && !hasMore && (
                  <p className="px-2 py-3 text-sm text-un1t-subtle">No one here.</p>
                )}
                {hasMore && (
                  <button
                    type="button"
                    onClick={() => loadMore(stage.id)}
                    disabled={columnLoading[stage.id]}
                    className={buttonClasses({ variant: 'secondary', size: 'sm', className: 'w-full' })}
                  >
                    {columnLoading[stage.id] ? 'Loading…' : `Load more (${loaded.length} of ${total})`}
                  </button>
                )}
              </div>
            </div>
          )
        })}

        {openContactId && (
          <ContactDrawer
            contactId={openContactId}
            columnContactIds={columnContactIds}
            locationId={locationId}
            stageSlug={openStageSlug}
            timezone={timezone}
            // WAITLIST.6 — the drawer's Cold item is derived-board-only, and
            // the board it opened from is the honest answer to "which board?"
            // (a card can only be dragged out of the board it is drawn on).
            // Passing what we already have costs the drawer no lookup.
            manual={manual}
            // C146 — the Task item follows Contacts at this studio.
            canTask={canTask}
            onNavigate={navigateContact}
            onClose={closeContact}
          />
        )}
      </div>
    </>
  )
}
