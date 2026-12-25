'use client'

// XERO-API.2 PR 2 — supplier autocomplete with inline "create new"
// fallback. Pattern mirrors Dext's supplier picker.
//
// Behaviour:
//   1. Type 2+ chars → debounced fetch to
//      /api/locations/<id>/xero/contacts?suppliers=1&q=…
//   2. Pick an existing contact → store xero_contact_id + name.
//   3. None of the results match → click "Create new contact"
//      → stores a pending-new sentinel:
//          {
//            kind: 'new',
//            name: <whatever was typed>,
//          }
//      PR 3 reads this sentinel inside the API push step and runs
//      upsertSupplierContact against Xero at send time.
//
// We expose the resolved value via onChange(value) where:
//   value = { kind:'existing', xero_contact_id, name, email? }
//        | { kind:'new', name }
//        | null
//
// Caller persists this into extracted_fields.xero_contact_ref so
// the downstream send step has everything it needs.

import { useState, useEffect, useRef } from 'react'
import { Search, X, UserPlus, AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui'

const MIN_QUERY = 2
const DEBOUNCE_MS = 200
// Abort a search that hasn't come back in time. Without this, a fetch
// that never settles (cold serverless start, dropped connection, a
// hung function) strands the picker on "Searching…" forever — the
// only `finally` that clears `loading` lives inside that fetch.
const REQUEST_TIMEOUT_MS = 12000

export default function XeroContactPicker({ locationId, value, onChange, label = 'Xero supplier', initialName }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState(initialName || '')
  const [results, setResults] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [stale, setStale] = useState(false)
  const wrapRef = useRef(null)
  const inputRef = useRef(null)
  const debounceRef = useRef(null)

  // Reset internal query when caller wipes value externally (e.g.
  // re-extraction returned a new supplier_name) BUT preserve the
  // user's in-progress typing.
  useEffect(() => {
    if (value === null && !open) setQuery(initialName || '')
  }, [value, initialName, open])

  // Close on outside click.
  useEffect(() => {
    if (!open) return
    const onClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [open])

  // Debounced search.
  useEffect(() => {
    if (!locationId) {
      // No location to search against — clear loading so the box
      // shows its idle state instead of a stranded "Searching…".
      setResults([])
      setLoading(false)
      return
    }
    if (debounceRef.current) clearTimeout(debounceRef.current)
    const q = query.trim()
    if (q.length < MIN_QUERY) {
      setResults([])
      setError(null)
      setLoading(false)
      return
    }
    setLoading(true)
    debounceRef.current = setTimeout(async () => {
      const controller = new AbortController()
      const abortTimer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
      try {
        const res = await fetch(
          `/api/locations/${locationId}/xero/contacts?suppliers=1&q=${encodeURIComponent(q)}&limit=25`,
          { signal: controller.signal }
        )
        const j = await res.json()
        if (!j.success) {
          setError(j.error || 'Search failed')
          setResults([])
        } else {
          setError(null)
          setResults(j.contacts || [])
          setStale(!!j.stale)
        }
      } catch (e) {
        setError(
          e?.name === 'AbortError'
            ? 'Search timed out. Check your connection and try again.'
            : 'The search did not work. Check your connection and try again.'
        )
        setResults([])
      } finally {
        clearTimeout(abortTimer)
        setLoading(false)
      }
    }, DEBOUNCE_MS)
    return () => debounceRef.current && clearTimeout(debounceRef.current)
  }, [query, locationId])

  function pickExisting(c) {
    onChange?.({
      kind: 'existing',
      xero_contact_id: c.xero_contact_id,
      name: c.name,
      email: c.email || null,
    })
    setQuery(c.name)
    setOpen(false)
  }

  function pickNew() {
    const name = query.trim()
    if (!name) return
    onChange?.({ kind: 'new', name })
    setOpen(false)
  }

  function clear() {
    onChange?.(null)
    setQuery('')
    setResults([])
    setOpen(false)
    inputRef.current?.focus()
  }

  // Determine which UX state we're in for the input affordance.
  //  - existing match → GREEN (good to send).
  //  - to-be-created supplier → RED. It doesn't block the API (the push
  //    creates it on send), but it's NOT a matched Xero contact, so the
  //    bookkeeper should eyeball it — auto-creating suppliers is a common
  //    source of Xero duplicates. Richard wants anything that isn't a
  //    clean existing match to stand out red.
  //  - nothing picked → RED empty state (see below) — that one genuinely
  //    blocks the Xero send ("No Xero supplier picked").
  const summary = (() => {
    if (!value) return null
    if (value.kind === 'existing') return { tone: 'success', text: value.name, sub: value.email || 'Existing Xero contact' }
    if (value.kind === 'new') return { tone: 'danger', text: value.name, sub: 'Not in Xero. A new supplier will be created on send, so check it first.' }
    return null
  })()

  return (
    <div className="block" ref={wrapRef}>
      <span className="block text-sm font-medium text-un1t-text">{label}</span>
      <div className="relative mt-1">
        {summary ? (
          // Chip-shaped read-only view of the current pick. Click X
          // to clear back to the search input.
          <div className={`flex items-center justify-between gap-2 rounded-lg border py-1.5 pl-3 pr-1 text-sm ${
            summary.tone === 'success' ? 'border-un1t-border bg-un1t-bg' : 'border-un1t-danger bg-tone-rose'
          }`}>
            <div className="min-w-0">
              <div className="truncate text-un1t-text">{summary.text}</div>
              <div className={summary.tone === 'success' ? 'truncate text-tone-mint-ink' : 'text-tone-rose-ink'}>
                {summary.tone === 'danger' && <AlertTriangle size={14} className="-mt-0.5 mr-1 inline-block" aria-hidden="true" />}
                {summary.sub}
              </div>
            </div>
            <Button variant="ghost" size="icon" className="max-md:h-11 max-md:w-11" onClick={clear} aria-label="Clear supplier">
              <X size={16} aria-hidden="true" />
            </Button>
          </div>
        ) : (
          // No supplier picked yet — RED, because this required field
          // blocks the Xero send until it's resolved.
          <div className="flex items-center gap-2 rounded-lg border border-un1t-danger bg-un1t-bg px-3 focus-within:ring-2 focus-within:ring-un1t-accent max-md:min-h-[44px]">
            <Search size={14} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
            <input
              ref={inputRef}
              aria-label={label}
              value={query}
              onChange={(e) => { setQuery(e.target.value); setOpen(true) }}
              onFocus={() => setOpen(true)}
              placeholder="Search Xero suppliers…"
              className="min-w-0 flex-1 bg-transparent py-2 text-sm text-un1t-text placeholder:text-un1t-muted focus:outline-none"
            />
          </div>
        )}

        {open && !summary && (
          <div className="absolute z-20 mt-1 flex max-h-72 w-full flex-col overflow-hidden rounded-lg border border-un1t-border bg-un1t-bg shadow-lg">
            {error && <div className="px-3 py-2 text-sm text-un1t-danger" role="alert">{error}</div>}
            {!error && query.trim().length < MIN_QUERY && (
              <div className="px-3 py-2 text-sm text-un1t-subtle">Type at least {MIN_QUERY} characters to search.</div>
            )}
            {!error && query.trim().length >= MIN_QUERY && loading && (
              <div className="px-3 py-2 text-sm text-un1t-subtle">Searching…</div>
            )}
            {!error && !loading && query.trim().length >= MIN_QUERY && results.length === 0 && (
              <div className="px-3 py-2 text-sm text-un1t-subtle">No suppliers match &ldquo;{query.trim()}&rdquo;.</div>
            )}
            <ul className="overflow-y-auto">
              {results.map((c) => (
                <li key={c.xero_contact_id}>
                  <button
                    type="button"
                    onClick={() => pickExisting(c)}
                    className="w-full px-3 py-2 text-left text-sm hover:bg-un1t-control max-md:min-h-[44px]"
                  >
                    <div className="text-un1t-text">{c.name}</div>
                    {c.email && <div className="text-un1t-subtle">{c.email}</div>}
                  </button>
                </li>
              ))}
            </ul>
            {query.trim().length >= MIN_QUERY && !loading && (
              <button
                type="button"
                onClick={pickNew}
                className="flex items-center gap-1.5 border-t border-un1t-border px-3 py-2 text-left text-sm text-un1t-text hover:bg-un1t-control max-md:min-h-[44px]"
              >
                <UserPlus size={14} className="shrink-0" aria-hidden="true" />
                Create new Xero contact: <strong className="min-w-0 truncate">{query.trim()}</strong>
              </button>
            )}
            {stale && (
              <div className="flex items-center gap-1.5 border-t border-un1t-border px-3 py-2 text-sm text-tone-apricot-ink">
                <AlertTriangle size={14} className="shrink-0" aria-hidden="true" /> This list is over 30 days old. Refresh it in Settings.
              </div>
            )}
          </div>
        )}
      </div>
      {!value && !open && (
        <p className="mt-1 text-sm text-un1t-danger">
          Pick or create a Xero supplier. It is needed to send to Xero.
        </p>
      )}
    </div>
  )
}
