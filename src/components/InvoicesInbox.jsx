'use client'

// INVOICES.1 — operator inbox component.
//
// Tabs:
//   • Quality review (status=received)
//   • Data review    (status in extracted, data_approved, quality_approved [if Extract failed])
//   • Forwarded      (status=forwarded)
//   • Rejected       (status=rejected)
//
// Each tab is a master-detail layout: list on the left, selected
// row's detail on the right. The detail panel changes shape based
// on the row's status:
//   • received / quality_approved → not read yet: "Being read", the reader's
//                         stop (duplicate, unreadable), or "Read now" + Reject.
//                         There is no quality approval step (INVSCREEN.2).
//   • extracted         → side-by-side: attachment preview + editable extracted-fields
//                         form + Approve / Reject buttons
//   • data_approved     → "Forwarding to Xero…" or retry button if forward failed
//   • forwarded         → read-only summary with Xero MessageID
//   • rejected          → read-only summary with reason + stage; Delete button
//   • not_invoice       → why, and "Move to Needs a look" (INVOICEPREP.3)
//
// INVOICEPREP.3 — rows are read and checked on arrival; review_reasons
// show as chips (see invoices/review-status.js).

import { useEffect, useMemo, useState, useCallback, useRef } from 'react'
import InboundStraysNotice from '@/components/invoices/InboundStraysNotice'
// BOOKKEEPER-APPROVALS.1 — read `?focus=<id>` so the drill-in from
// /approvals lands on the right row + correct tab.
import { useSearchParams } from 'next/navigation'
import BulkActionBar from '@/components/invoices/BulkActionBar'
import BulkUploadPanel from '@/components/invoices/BulkUploadPanel'
import InboxDetail from '@/components/invoices/InboxDetail'
import InboxList from '@/components/invoices/InboxList'
import { ForwardingAddresses, PileTabs } from '@/components/invoices/InboxToolbar'
import { LIST_LIMIT } from '@/components/invoices/invoice-format'
import { Button } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { Notice, TOUCH } from '@/components/contact/profile-ui'
import { NOT_KNOWN, changeProblem, readProblem } from '@/components/money/answers'
import { describeApiError } from '@/lib/api-error'
import { inPile, pileCounts } from '@/components/invoices/review-status'

// INVOICES-QUEUE.1 PR 2 — source_type is the primary nav. Status
// becomes a secondary filter via STATUS_FILTERS. "To do" (the
// default) means everything except sent + rejected, split into piles.
const SOURCE_TABS = [
  { key: 'all',                label: 'All',          sourceTypes: null },
  { key: 'supplier_email',     label: 'Supplier',     sourceTypes: ['supplier_email'] },
  { key: 'contractor_invoice', label: 'Contractor',   sourceTypes: ['contractor_invoice'] },
  { key: 'fte_expense_item',   label: 'Expenses',     sourceTypes: ['fte_expense_item'] },
  { key: 'card_receipt',       label: 'Card receipts',sourceTypes: ['card_receipt'] },
  { key: 'car_document',       label: 'Car documents',sourceTypes: ['car_document'] },
]

// INVSCREEN.2 — three views. "To do" also loads what the reader set aside as
// not an invoice, which shows as its own pile, so there is no separate filter.
const STATUS_FILTERS = [
  { key: 'pending',   label: 'To do',    statuses: ['received', 'quality_approved', 'extracted', 'data_approved', 'not_invoice'] },
  { key: 'forwarded', label: 'Sent',     statuses: ['forwarded'] },
  { key: 'rejected',  label: 'Rejected', statuses: ['rejected'] },
  { key: 'all',       label: 'All',      statuses: null },
]

// ONESCREEN.1 — breathing room under the workspace, and what the fixed bulk
// action bar covers while rows are ticked.
const WORK_BOTTOM_GAP = 16
const BULK_BAR_ROOM = 150

export default function InvoicesInbox({ locations, isMaster, isBookkeeper = false }) {
  // BOOKKEEPER-APPROVALS.1 — `?focus=<id>` arrives when the user
  // clicked a row in /approvals. We seed selectedId from it and
  // remember whether we've already consumed it so the focus is
  // sticky across re-fetches (but the user can still click off it).
  const searchParams = useSearchParams()
  const focusId = searchParams?.get('focus') || null
  const [sourceTab, setSourceTab] = useState('all')
  const [statusFilter, setStatusFilter] = useState('pending')
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  // Which filters `rows` were read for: rows of another filter are never shown
  // under this one when its own read failed.
  const loadedForRef = useRef(null)
  const [selectedId, setSelectedId] = useState(focusId)
  const [locationFilter, setLocationFilter] = useState('all')
  // INVSCREEN.1 — which pile of the To do list is shown.
  const [pile, setPile] = useState('review')
  // ONESCREEN.1 — the addresses and upload live behind one toolbar button.
  const [addOpen, setAddOpen] = useState(false)
  // The height left for the workspace on a wide screen (see the root element).
  const rootRef = useRef(null)
  const [workHeight, setWorkHeight] = useState(700)
  useEffect(() => {
    const measure = () => {
      const el = rootRef.current
      if (!el) return
      // The page's scroller is the nearest scrolling ancestor; measure from the
      // root's place in it, so a scrolled page does not shrink the workspace.
      let scroller = el.parentElement
      while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement
      const top = el.getBoundingClientRect().top + (scroller ? scroller.scrollTop : window.scrollY) - (scroller ? scroller.getBoundingClientRect().top : 0)
      const room = (scroller ? scroller.clientHeight : window.innerHeight) - top - WORK_BOTTOM_GAP
      setWorkHeight(Math.round(room))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  // After a send, open the row that followed the sent one (set by onSent).
  const advanceToRef = useRef(null)
  // INVOICES-QUEUE.1 PR 2 — multi-select state for bulk actions.
  // Selection persists across tab switches (Set tracks ids; rows
  // not in the current filter just don't render their checkbox).
  const [bulkSelection, setBulkSelection] = useState(() => new Set())
  const [bulkBusy, setBulkBusy] = useState(null)
  const [bulkError, setBulkError] = useState(null)
  const [bulkSummary, setBulkSummary] = useState(null)
  // INVOICEPREP.3 — "Open the earlier one": the earlier row, read by id, is
  // held here until the list contains it, so the selection never falls back
  // to the top row; missingEarlierId marks one that could not be found.
  const [pinnedRow, setPinnedRow] = useState(null)
  const pinnedIdRef = useRef(null)
  const [missingEarlierId, setMissingEarlierId] = useState(null)

  const activeStatuses = useMemo(
    () => STATUS_FILTERS.find((s) => s.key === statusFilter)?.statuses,
    [statusFilter],
  )
  const activeSourceTypes = useMemo(
    () => SOURCE_TABS.find((t) => t.key === sourceTab)?.sourceTypes,
    [sourceTab],
  )

  const loadRows = useCallback(async (opts = {}) => {
    if (!opts.silent) setLoading(true)
    setError(null)
    const params = new URLSearchParams()
    try {
      if (activeStatuses) params.set('status', activeStatuses.join(','))
      if (activeSourceTypes) params.set('source_type', activeSourceTypes.join(','))
      // 'all' is sent as such: leaving it out means "the active studio only".
      params.set('location_id', locationFilter)
      params.set('limit', String(LIST_LIMIT))
      const res = await fetch(`/api/invoices-inbox?${params.toString()}`)
      const j = await res.json()
      if (!j.success) throw new Error(describeApiError(j, 'Could not load the invoices. Try again.'))
      setRows(j.data || [])
      loadedForRef.current = params.toString()
      setSelectedId((prev) => {
        // Prefer the URL-supplied focus on first load if it's in
        // the result set; otherwise keep the user's last pick if
        // still visible; otherwise default to the top row.
        // ONESCREEN.1 — "send and next": the sent row has left the list, so
        // open the one that followed it.
        const advanceTo = advanceToRef.current
        advanceToRef.current = null
        if (advanceTo && (j.data || []).some((r) => r.id === advanceTo)) return advanceTo
        const desired = prev || focusId
        if (desired && (j.data || []).some((r) => r.id === desired)) return desired
        if (desired && desired === pinnedIdRef.current) return desired
        // Default to the first row that is not a set-aside duplicate or unreadable file.
        const list = j.data || []
        return (list.find((r) => inPile(r, 'review')) || list[0])?.id || null
      })
    } catch (e) {
      const stale = loadedForRef.current === params.toString()
      if (!stale) { loadedForRef.current = null; setRows([]) }
      setError({ text: readProblem(e, 'the invoices'), stale })
    } finally {
      setLoading(false)
    }
  }, [activeStatuses, activeSourceTypes, locationFilter, focusId])

  useEffect(() => { loadRows() }, [loadRows])

  // BOOKKEEPER-APPROVALS.1 — if we arrived with a `?focus=<id>` but
  // the row isn't in the current view (e.g. drilled in from
  // /approvals while we're on the Forwarded tab), broaden filters
  // once so the row IS visible. Runs after the first load resolves.
  useEffect(() => {
    if (!focusId || loading) return
    if (rows.some((r) => r.id === focusId)) return
    // Row not in view — open it up.
    setStatusFilter('all')
    setSourceTab('all')
    if (locationFilter !== 'all') setLocationFilter('all')
  // We want this to fire ONCE the first time we discover the row
  // is missing; subsequent rows changes shouldn't keep re-opening
  // filters. The dependency on `rows.length === 0` would be too
  // aggressive; key on rows identity instead.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, loading])

  const selected = rows.find((r) => r.id === selectedId)
    || (pinnedRow && pinnedRow.id === selectedId ? pinnedRow : null)

  // INVSCREEN.1 — the piles apply to To do only.
  const piled = statusFilter === 'pending'
  const counts = useMemo(() => pileCounts(rows), [rows])
  const visibleRows = useMemo(
    () => (piled ? rows.filter((r) => inPile(r, pile)) : rows),
    [rows, piled, pile],
  )
  // A row opened from elsewhere (a focus link, "Open the earlier one") may sit
  // in the other pile: show the pile that holds it.
  useEffect(() => {
    if (!piled) return
    const row = rows.find((r) => r.id === selectedId)
    if (row && !inPile(row, pile)) {
      setPile(inPile(row, 'not_invoice') ? 'not_invoice' : inPile(row, 'aside') ? 'aside' : 'review')
    }
  // Only a change of selection or of the loaded rows moves the pile.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, rows, piled])
  // ONESCREEN.1 — stepping through the visible list (arrows, J and K), and
  // moving on after a send.
  const selectedIndex = visibleRows.findIndex((r) => r.id === selectedId)
  function stepRow(delta) {
    const next = visibleRows[selectedIndex + delta]
    if (next) selectRow(next.id)
  }
  function onSent() {
    const next = visibleRows[selectedIndex + 1] || visibleRows[selectedIndex - 1]
    advanceToRef.current = next ? next.id : null
    return loadRows()
  }
  const stepRef = useRef(stepRow)
  useEffect(() => { stepRef.current = stepRow })
  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      if (e.key === 'j') stepRef.current(1)
      else if (e.key === 'k') stepRef.current(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  function choosePile(next) {
    setPile(next)
    const first = rows.find((r) => inPile(r, next))
    if (first && !(selected && inPile(selected, next))) selectRow(first.id)
  }

  function selectRow(id) {
    pinnedIdRef.current = null
    setPinnedRow(null)
    setMissingEarlierId(null)
    setSelectedId(id)
  }

  // INVOICEPREP.3 — "Open the earlier one" on a possible duplicate. A row in
  // the loaded list is selected directly; otherwise it is read by id and the
  // filters are widened so the list can show it. If it cannot be read, the
  // current selection stays and the panel says so.
  async function openRow(id) {
    if (!id) return
    setMissingEarlierId(null)
    if (rows.some((r) => r.id === id)) { selectRow(id); return }
    const fromId = selectedId
    try {
      const res = await fetch(`/api/invoices-inbox/${id}`)
      const j = await res.json()
      if (!j?.success || !j.data) throw new Error('not found')
      pinnedIdRef.current = id
      setPinnedRow(j.data)
      setSelectedId(id)
      setStatusFilter('all')
      setSourceTab('all')
      setLocationFilter('all')
    } catch {
      setMissingEarlierId(fromId)
    }
  }

  // INVOICEPREP.3 — a restored row is back in To do; show it there.
  function onRestored(id) {
    setSelectedId(id)
    if (statusFilter === 'pending') loadRows()
    else setStatusFilter('pending')
  }

  // INV-BULK.3 — while any visible row is queued or mid-analysis,
  // poll silently every 5s so the operator watches the queue drain
  // (received/quality_approved → extracted) without manual refresh.
  // INVOICEPREP.3 — only rows still waiting to be read keep the poll going.
  const queueActive = useMemo(
    () => rows.some((r) => r.analysis_queued_at && ['received', 'quality_approved'].includes(r.status)),
    [rows],
  )
  useEffect(() => {
    if (!queueActive) return
    const t = setInterval(() => { loadRows({ silent: true }) }, 5000)
    return () => clearInterval(t)
  }, [queueActive, loadRows])

  // Tab counts — quick lookup so each tab's badge reflects pending
  // work without re-fetching per tab. We re-derive whenever rows
  // change. Caveat: the counts reflect what's CURRENTLY loaded
  // (post-filter on status + location). For the cross-tab counts
  // to be fully accurate would require a separate count endpoint;
  // for PR 2 the local count is "close enough" — the operator
  // clicks a tab to see the real list anyway.
  const sourceCounts = useMemo(() => {
    // Rows set aside as not an invoice are loaded with To do but are not work.
    const counted = rows.filter((r) => r.status !== 'not_invoice')
    const acc = { all: counted.length }
    for (const r of counted) acc[r.source_type] = (acc[r.source_type] || 0) + 1
    return acc
  }, [rows])

  // Bulk-action helpers.
  function toggleSelection(id) {
    setBulkSelection((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  function clearSelection() { setBulkSelection(new Set()); setBulkSummary(null) }
  function selectAllVisible() {
    const next = new Set(bulkSelection)
    for (const r of visibleRows) next.add(r.id)
    setBulkSelection(next)
  }
  async function runBulk(action, body) {
    setBulkBusy(action)
    setBulkError(null)
    setBulkSummary(null)
    try {
      const res = await fetch(`/api/invoices-inbox/bulk-${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const j = await res.json()
      if (!j.success) throw new Error(describeApiError(j, NOT_KNOWN))
      setBulkSummary({ action, ...j.data })
      await loadRows()
      return true
    } catch (e) {
      setBulkError(changeProblem(e))
      return false
    } finally {
      setBulkBusy(null)
    }
  }

  const selectedRows = useMemo(
    () => rows.filter((r) => bulkSelection.has(r.id)),
    [rows, bulkSelection],
  )

  // INVHARDEN.1 — "Extract selected" queues every chosen row for reading. It
  // used to read the first ten in the request itself, which could run past the
  // route's time limit on slow files and applied a different rule to those ten.
  // The queue reads within seconds and the list polls while it drains.
  async function extractSelected() {
    const ids = selectedRows
      .filter((r) => ['received', 'quality_approved'].includes(r.status) && !r.analysis_claimed_at)
      .map((r) => r.id)
    if (!ids.length) return
    setBulkBusy('extract')
    setBulkError(null)
    setBulkSummary(null)
    try {
      const res = await fetch('/api/invoices-inbox/bulk-queue-analysis', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }),
      })
      const j = await res.json()
      if (!j.success) throw new Error(describeApiError(j, NOT_KNOWN))
      setBulkSummary({ action: 'Extract', counts: j.data?.counts || {} })
      setBulkSelection(new Set()) // clear so the same rows aren't re-sent
      await loadRows()
    } catch (e) {
      setBulkError(changeProblem(e))
    } finally {
      setBulkBusy(null)
    }
  }

  return (
    // ONESCREEN.1 — on a wide screen (xl) the whole screen is one fixed-height
    // workspace: a single toolbar, then the list, the document and the fields
    // side by side, each scrolling on its own, so the page itself never
    // scrolls. Below xl it stacks and scrolls as before. `--inv-h` is the room
    // left under the toolbar's top edge, measured (the hub strip above is not
    // always there); the fixed bulk bar takes its share while it is shown.
    <div
      ref={rootRef}
      style={{ '--inv-h': `${Math.max(420, workHeight - (isBookkeeper && bulkSelection.size > 0 ? BULK_BAR_ROOM : 0))}px` }}
      className={`flex flex-col gap-3 xl:h-[var(--inv-h)] ${isBookkeeper && bulkSelection.size > 0 ? 'pb-44 xl:pb-0' : ''}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-2xl font-bold text-un1t-text max-md:w-full green:text-[26px] green:leading-[1.15]">Invoices</h1>
        {piled && <PileTabs active={pile} counts={error && !error.stale ? null : counts} onChoose={choosePile} />}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2 max-md:w-full">
          <select aria-label="Source" value={sourceTab} onChange={(e) => setSourceTab(e.target.value)} className={`max-md:flex-1 max-md:basis-[45%] md:max-w-[144px] ${INPUT}`}>
            {SOURCE_TABS.map((t) => {
              const count = sourceCounts[t.key === 'all' ? 'all' : t.sourceTypes[0]] || 0
              return <option key={t.key} value={t.key}>{t.key === 'all' ? 'All sources' : t.label}{count > 0 ? ` (${count})` : ''}</option>
            })}
          </select>
          <select aria-label="Status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`max-md:flex-1 max-md:basis-[45%] ${INPUT}`}>
            {STATUS_FILTERS.map((s) => (
              <option key={s.key} value={s.key}>{s.label}</option>
            ))}
          </select>
          {locations.length > 1 && (
            <select aria-label="Location" value={locationFilter} onChange={(e) => setLocationFilter(e.target.value)} className={`max-md:flex-1 max-md:basis-[45%] ${INPUT}`}>
              <option value="all">All locations</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          )}
          <div className="relative max-md:flex-1 max-md:basis-[45%]">
            <Button variant="secondary" size="sm" className={`whitespace-nowrap max-md:w-full ${TOUCH}`} aria-expanded={addOpen} onClick={() => setAddOpen((v) => !v)}>
              Add invoices
            </Button>
            {addOpen && (
              <div className="absolute right-0 top-full z-30 mt-2 w-[min(34rem,calc(100vw-2rem))] space-y-5 rounded-xl border border-un1t-border bg-un1t-bg p-4 shadow-lg">
                <ForwardingAddresses locations={locations} />
                <BulkUploadPanel
                  locations={locations}
                  defaultLocationId={locationFilter !== 'all' ? locationFilter : (locations.length === 1 ? locations[0].id : null)}
                  onUploaded={loadRows}
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {isMaster && <InboundStraysNotice />}

      {error && (
        <Notice role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="min-w-0 flex-1">{error.stale && 'This list may be out of date. '}<span>{error.text}</span></span>
          <Button variant="secondary" size="sm" className={TOUCH} loading={loading} onClick={() => loadRows()}>Try again</Button>
        </Notice>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)] gap-3 xl:flex-1 xl:min-h-0">
        <InboxList
          rows={visibleRows}
          capped={rows.length >= LIST_LIMIT}
          showLocation={locationFilter === 'all' && locations.length > 1}
          loading={loading}
          failed={!!error && !error.stale}
          selectedId={selectedId}
          onSelect={selectRow}
          isBookkeeper={isBookkeeper}
          bulkSelection={bulkSelection}
          onToggleSelect={toggleSelection}
          onSelectAll={selectAllVisible}
          onClearSelection={clearSelection}
        />
        <InboxDetail
          row={selected}
          onChanged={loadRows}
          onSent={onSent}
          onStep={stepRow}
          canStep={{ prev: selectedIndex > 0, next: selectedIndex >= 0 && selectedIndex < visibleRows.length - 1 }}
          onOpenRow={openRow}
          onRestored={onRestored}
          earlierMissing={!!selectedId && missingEarlierId === selectedId}
          isMaster={isMaster}
        />
      </div>

      {/* Bookkeeper-gated floating action bar — sticks to the bottom
          of the viewport when rows are selected. Hidden entirely for
          non-bookkeepers (no point teasing actions they can't run). */}
      {isBookkeeper && bulkSelection.size > 0 && (
        <BulkActionBar
          selectedCount={bulkSelection.size}
          selectedRows={selectedRows}
          busy={bulkBusy}
          error={bulkError}
          summary={bulkSummary}
          onExtract={extractSelected}
          onSend={() => runBulk('send', { ids: Array.from(bulkSelection) })}
          onMarkInXero={(ids) => runBulk('mark-in-xero', { ids })}
          onReject={(reason) => runBulk('reject', { ids: Array.from(bulkSelection), reason })}
          onClear={clearSelection}
        />
      )}
    </div>
  )
}
