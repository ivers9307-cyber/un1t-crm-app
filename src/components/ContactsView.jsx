'use client'

// /contacts page top-level — owns:
//   - simple status chip filter (existing UX, URL-driven)
//   - free-text search box
//   - advanced filter via AudienceBuilder (the same one campaigns use)
//   - the table itself, with bulk-select handled by ContactsTable
//
// Two data paths:
//   - When no advanced filter is set, server-rendered initial contacts
//     are shown (the parent server component handed them to us).
//   - When advanced filter has ≥1 row, we POST /api/contacts/search and
//     render the API's response. Status chips + search are passed
//     through as well so they compose with the audience filter.
//
// This keeps the no-filter case fast (zero client round-trips, server
// HTML is already in the bundle) while unlocking power-user filtering
// when the operator opts in.

import { useState, useEffect, useCallback, useMemo } from 'react'
import Link from 'next/link'
import { Search, SlidersHorizontal, X, Save, Trash2 } from 'lucide-react'
import { Button, ConfirmDialog, Loading } from '@/components/ui'
import { INPUT, chipClasses } from './field-classes'
import AudienceBuilder from './AudienceBuilder'
import ContactsTable from './ContactsTable'
import { hasMoreContacts, CONTACTS_PAGE_SIZE } from '@/lib/contacts-pagination'

// FUNNEL.1 — chip values are the canonical classifier-derived funnel
// slugs (mig 350): four lead columns, the win column, and the three
// off-funnel pools.
const STATUSES = ['', 'new_lead', 'rebook', 'first_class', 'second_class', 'trial_done',
  'converted', 'member', 'pack_member', 'classpass', 'cold_lead', 'dormant']

export default function ContactsView({
  initialContacts,
  locationId,
  // TZ.4 — the studio's IANA zone: the audience builder's "today".
  locationTimeZone = null,
  crossoverContext = {},
  listFlags = {},
  initialStatus = '',
  initialSearch = '',
  canMerge = false,
  canDelete = false,
  canTag = false,
  canExport = false,
  // SEGMENTROUTE.1 (R1): saving and deleting a segment need Contacts AND
  // Email at this studio; the page passes the server's canWriteSegmentsAt.
  // Default false so a caller that forgets it offers nothing the API refuses.
  canSaveSegments = false,
}) {
  const [status, setStatus] = useState(initialStatus)
  const [search, setSearch] = useState(initialSearch)
  // Audience filter state — { logic, filters: [{ field, op, value }] }
  // or null when not in advanced mode.
  const [filter, setFilter] = useState(null)
  const [showAdvanced, setShowAdvanced] = useState(false)
  // CONTACT-DEDUP — the list shows ONE row per linked person (the group
  // primary). Toggling this on re-queries the API WITHOUT the primary_only
  // filter so the operator can see/reach the folded duplicate accounts.
  const [showDuplicates, setShowDuplicates] = useState(false)

  // Client-fetched list (populated when advanced filter is active).
  // null means "use initialContacts from the server"; an array means
  // "we have the API result, show it".
  const [clientContacts, setClientContacts] = useState(null)
  const [clientCrossoverContext, setClientCrossoverContext] = useState({})
  const [clientListFlags, setClientListFlags] = useState({})
  const [count, setCount] = useState(null)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState(null)

  // Saved segments — list loaded once on mount. State for the small
  // "Save segment" inline form sits next to it so the inline 'X'
  // dismiss can clear both.
  const [segments, setSegments] = useState([])
  const [activeSegmentId, setActiveSegmentId] = useState(null)
  const [savingSegment, setSavingSegment] = useState(false)
  const [showSaveForm, setShowSaveForm] = useState(false)
  const [segmentName, setSegmentName] = useState('')
  const [segmentError, setSegmentError] = useState(null)

  const loadSegments = useCallback(async () => {
    try {
      const res = await fetch(`/api/contacts/segments?location_id=${encodeURIComponent(locationId)}`)
      const json = await res.json()
      if (json.success) setSegments(json.segments || [])
    } catch {
      // Silent — saved segments are an enhancement, not a critical path.
    }
  }, [locationId])

  useEffect(() => { loadSegments() }, [loadSegments])

  function applySegment(segment) {
    setFilter(segment.filter)
    setActiveSegmentId(segment.id)
    setShowAdvanced(true)
  }

  async function saveCurrent() {
    if (!segmentName.trim()) {
      setSegmentError('Name is required')
      return
    }
    setSavingSegment(true)
    setSegmentError(null)
    try {
      const res = await fetch('/api/contacts/segments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: segmentName.trim(),
          filter: filter || { logic: 'and', filters: [] },
          location_id: locationId,
        }),
      })
      const json = await res.json()
      if (!json.success) {
        setSegmentError(json.error || 'Save failed')
        return
      }
      setSegments(prev => [...prev, json.segment].sort((a, b) => a.name.localeCompare(b.name)))
      setActiveSegmentId(json.segment.id)
      setSegmentName('')
      setShowSaveForm(false)
    } finally {
      setSavingSegment(false)
    }
  }

  // The saved segment waiting for a yes to its deletion, and how that went.
  const [toDelete, setToDelete] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState(null)
  function askDelete(segment) { setDeleteError(null); setToDelete(segment) }

  async function deleteSegment(segmentId) {
    setDeleting(true)
    setDeleteError(null)
    try {
      const res = await fetch(`/api/contacts/segments/${segmentId}`, { method: 'DELETE' })
      const json = await res.json()
      if (!json.success) {
        setDeleteError(json.error || 'Delete failed')
        return
      }
      setSegments(prev => prev.filter(s => s.id !== segmentId))
      if (activeSegmentId === segmentId) setActiveSegmentId(null)
      setToDelete(null)
    } catch (e) {
      setDeleteError(e.message || 'Network error')
    } finally {
      setDeleting(false)
    }
  }

  // We're "active" (using the API path) whenever the operator has
  // either added an advanced filter row OR typed in the search box.
  // Status chips alone keep us on the server-rendered path so back
  // navigation + URL sharing keep working. The search box re-fetches
  // because it has no URL counterpart in client mode.
  const filterRowCount = filter?.filters?.length || 0
  // SEARCH.1 (2026-05-13): search ALSO triggers the API path. Pre-fix,
  // search-only with no advanced filter was client-side-only filtering
  // over the first 200 server-rendered contacts, so a contact outside
  // that 200-row window was unfindable. The API path searches the
  // whole table.
  // showDuplicates also forces the API path: the server-rendered
  // initialContacts are already deduped (is_primary_contact=true), so the
  // only way to surface the folded accounts is to re-query without it.
  const apiActive = filterRowCount > 0 || !!(search?.trim()) || showDuplicates

  // Build the body for /api/contacts/search. Memoised so the effect
  // doesn't re-run on every render — it should only re-fire when the
  // composite state changes.
  //
  // SEARCH.1 fix-up: send `filter` ONLY when there's a real filter
  // object — pre-fix it was gated on `apiActive` which now also turns
  // true on search-only, sending `filter: null` and tripping the
  // zod schema's "Invalid input" reject. The two flags are now
  // independent: apiActive controls whether we hit the API at all,
  // filterRowCount controls whether we send a filter clause.
  const body = useMemo(() => ({
    filter: filterRowCount > 0 ? filter : undefined,
    search: search || undefined,
    location_id: locationId,
    // ORGCONTACTS.2 — the route lists every contact with a relationship at
    // the studio (the crossover pill reads studio_is_crossover); no opt-in.
    // Fold linked people to one row unless the operator opted to see dupes.
    primary_only: !showDuplicates,
  }), [filterRowCount, filter, search, locationId, showDuplicates])

  // Fetch one page from the search route. `append` accumulates onto `base`
  // (captured at click time) so "Load more" grows the list; a fresh
  // filter/search fetches offset 0 and replaces. The status chip is applied
  // downstream in visibleContacts, so pages are stored raw.
  const fetchPage = useCallback(async ({ offset, append, base }) => {
    if (append) setLoadingMore(true)
    else setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/contacts/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, limit: CONTACTS_PAGE_SIZE, offset }),
      })
      const json = await res.json()
      if (!json.success) {
        setError(json.error || 'Search failed')
        return
      }
      const incoming = json.contacts || []
      setCount(json.count)
      // Merge, never replace: `append` grows the contact list, so replacing the
    // decoration map would strip the pills off every earlier page.
    setClientCrossoverContext((prev) => (append ? { ...prev, ...(json.crossoverContext || {}) } : (json.crossoverContext || {})))
    setClientListFlags((prev) => (append ? { ...prev, ...(json.listFlags || {}) } : (json.listFlags || {})))
      setClientContacts(append ? [...(base || []), ...incoming] : incoming)
    } catch (e) {
      setError(e.message || 'Network error')
    } finally {
      if (append) setLoadingMore(false)
      else setLoading(false)
    }
  }, [body])

  // Re-fetch when advanced filter or search text changes. Status chip
  // changes don't trigger a fetch — we filter client-side from the
  // already-loaded list (same reasoning as above).
  useEffect(() => {
    if (!apiActive) {
      setClientContacts(null)
      setCount(null)
      return
    }
    fetchPage({ offset: 0, append: false })
  }, [apiActive, fetchPage])

  // Status filter + search applied client-side over initialContacts
  // when we're not using the API. Mirrors the server-rendered
  // behaviour (URL ?status=… still drives the chip selection) but
  // also makes the search box live-filter as you type without
  // needing the advanced-filter panel open.
  //
  // FUNNEL.1 — the old active_trial chip's ClassPass carve-out is
  // gone: ClassPass PAYG contacts now classify into their own
  // 'classpass' stage, so they never share a chip with trialists.
  const visibleContacts = useMemo(() => {
    let rows = clientContacts !== null ? clientContacts : initialContacts
    // ORGCONTACTS.4 (decision 3): the stage AT this studio, the column the
    // server page filtered on (studio_contacts.studio_stage_slug).
    if (status) rows = rows.filter(c => c.studio_stage_slug === status)
    // SEARCH.1: when apiActive, the API has already done a wider
    // search (name + email + first_name + last_name + phone, multi-
    // token). Re-applying a name/email-only filter client-side would
    // strip phone-matched / surname-matched rows. Only run the
    // client-side search filter when we're using the initial server-
    // rendered list (no advanced filter, no search box value).
    if (search?.trim() && !apiActive) {
      const needle = search.trim().toLowerCase()
      rows = rows.filter(c =>
        (c.name && c.name.toLowerCase().includes(needle))
        || (c.email && c.email.toLowerCase().includes(needle))
      )
    }
    return rows
  }, [clientContacts, initialContacts, status, search, apiActive])

  function clearAdvanced() {
    setFilter(null)
    setShowAdvanced(false)
    setActiveSegmentId(null)
    setShowSaveForm(false)
  }

  // When the user edits filters by hand, drop the "active segment"
  // highlight — they're working on a derived/dirty version now and
  // would need to overwrite the segment to persist their changes.
  function handleFilterChange(next) {
    setFilter(next)
    setActiveSegmentId(null)
  }

  // Use the client-path context when the API result is showing, else the
  // server-rendered initial context. Mirrors the clientContacts vs
  // initialContacts choice in visibleContacts.
  const activeCrossoverContext = clientContacts !== null ? clientCrossoverContext : crossoverContext
  const activeListFlags = clientContacts !== null ? clientListFlags : listFlags

  // Pagination (lift the 200-row cap). rawLoaded is the un-overlaid loaded list
  // — the server initial 200, or the accumulated search pages. "Load more"
  // appends the next page from the search route (which orders identically, so
  // paging past 200 stitches cleanly onto the server-rendered first page).
  const rawLoaded = clientContacts !== null ? clientContacts : initialContacts
  const hasMore = hasMoreContacts({ loadedLength: rawLoaded.length, count })
  function loadMore() {
    const base = clientContacts !== null ? clientContacts : initialContacts
    fetchPage({ offset: base.length, append: true, base })
  }

  return (
    <div>
      {/* Search, then the one button that opens every other filter. */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <form className="relative min-w-0 flex-[1_1_240px] md:max-w-md" onSubmit={(e) => e.preventDefault()}>
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-un1t-subtle" />
          <input
            type="text"
            name="q"
            aria-label="Search contacts"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or email..."
            className={`${INPUT} w-full !pl-9`}
          />
        </form>
        <Button
          variant="secondary"
          icon={SlidersHorizontal}
          onClick={() => setShowAdvanced(o => !o)}
          aria-expanded={showAdvanced}
          title="Filter by any contact field"
        >
          Filters{filterRowCount > 0 ? ` (${filterRowCount})` : ''}
        </Button>
        {filterRowCount > 0 && (
          <Button variant="ghost" icon={X} onClick={clearAdvanced} title="Clear advanced filter">Clear</Button>
        )}
      </div>

      {/* Status chips — keep the URL-driven UX so links into a status
          continue to work (and the back button does what you'd expect).
          One line that scrolls sideways on a phone. */}
      <nav aria-label="Stage" className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0">
        {STATUSES.map(s => (
          <Link
            key={s}
            href={`/contacts${s ? `?status=${s}` : ''}`}
            onClick={() => setStatus(s)}
            aria-current={status === s ? 'true' : undefined}
            className={chipClasses(status === s)}
          >
            <span className="inline-block first-letter:uppercase">{s ? s.replace('_', ' ') : 'All'}</span>
          </Link>
        ))}
      </nav>

      {/* Saved segments — visible whenever any segments exist. Click to
          apply; the bin deletes. */}
      {segments.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="text-sm text-un1t-subtle">Saved</span>
          {segments.map(s => (
            <span key={s.id} className={`${chipClasses(activeSegmentId === s.id)} !px-0`}>
              <button
                type="button"
                onClick={() => applySegment(s)}
                className={`self-stretch rounded-full pl-3 ${canSaveSegments ? 'pr-1' : 'pr-3'}`}
                title={s.description || 'Apply this saved segment'}
              >
                {s.name}
              </button>
              {canSaveSegments && (
                <button
                  type="button"
                  onClick={() => askDelete(s)}
                  aria-label={`Delete saved segment ${s.name}`}
                  className="grid min-w-[36px] place-items-center self-stretch rounded-full pr-1 opacity-70 hover:text-un1t-danger hover:opacity-100 md:min-w-[28px]"
                  title="Delete segment"
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {/* CONTACT-DEDUP — the list shows one profile per person; this reveals
          the folded linked accounts when an operator needs them. */}
      <label className="mb-4 flex min-h-[44px] cursor-pointer select-none items-center gap-2 text-sm text-un1t-subtle md:min-h-0">
        <input
          type="checkbox"
          checked={showDuplicates}
          onChange={(e) => setShowDuplicates(e.target.checked)}
          className="h-4 w-4 shrink-0 accent-un1t-accent"
        />
        Show linked duplicates. The list folds each person down to one profile.
      </label>

      {/* Advanced filter panel — only renders when toggled open. */}
      {showAdvanced && (
        <div className="mb-5 space-y-3 rounded-xl border border-un1t-border bg-un1t-surface p-4 green:rounded-[16px] green:border-0">
          <AudienceBuilder
            filter={filter}
            onChange={handleFilterChange}
            audienceCount={apiActive ? count : null}
            locationId={locationId}
            timeZone={locationTimeZone}
          />

          {/* Save-as-segment row. Only visible when there's at least
              one filter row to save, and only to a caller the API lets
              save (SEGMENTROUTE.1: Contacts AND Email here). */}
          {canSaveSegments && filterRowCount > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-t border-un1t-border pt-3">
              {showSaveForm ? (
                <>
                  <input
                    type="text"
                    autoFocus
                    aria-label="Segment name"
                    value={segmentName}
                    onChange={(e) => setSegmentName(e.target.value)}
                    placeholder="Segment name (e.g. Cold leads with low credits)"
                    className={`${INPUT} flex-[1_1_220px]`}
                    onKeyDown={(e) => { if (e.key === 'Enter') saveCurrent() }}
                  />
                  <Button onClick={saveCurrent} loading={savingSegment}>{savingSegment ? 'Saving…' : 'Save'}</Button>
                  <Button variant="ghost" onClick={() => { setShowSaveForm(false); setSegmentName(''); setSegmentError(null) }}>
                    Cancel
                  </Button>
                </>
              ) : (
                <Button variant="secondary" size="sm" icon={Save} onClick={() => setShowSaveForm(true)}>Save as segment</Button>
              )}
            </div>
          )}

          {segmentError && <p role="alert" className="text-sm font-medium text-un1t-danger">{segmentError}</p>}
        </div>
      )}

      {error && (
        <div role="alert" className="mb-3 rounded-lg bg-tone-rose px-3 py-2 text-sm text-tone-rose-ink">{error}</div>
      )}

      {loading && <div className="mb-3 text-sm"><Loading inline label="Loading…" /></div>}

      <ContactsTable contacts={visibleContacts} locationId={locationId} crossoverContext={activeCrossoverContext} listFlags={activeListFlags} canMerge={canMerge} canDelete={canDelete} canTag={canTag} canExport={canExport} />

      {hasMore && (
        <div className="mt-4 flex flex-col items-center gap-2">
          <Button variant="secondary" onClick={loadMore} loading={loadingMore}>{loadingMore ? 'Loading…' : 'Load more'}</Button>
          {count !== null && (
            <span className="text-sm text-un1t-subtle">Showing {rawLoaded.length} of {count}</span>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(toDelete)}
        title="Delete this saved segment?"
        confirmLabel="Delete segment"
        cancelLabel="Keep it"
        danger
        busy={deleting}
        error={deleteError}
        onConfirm={() => deleteSegment(toDelete.id)}
        onClose={() => setToDelete(null)}
      >
        {toDelete ? `“${toDelete.name}” will no longer be offered as a saved filter.` : null}
      </ConfirmDialog>
    </div>
  )
}
