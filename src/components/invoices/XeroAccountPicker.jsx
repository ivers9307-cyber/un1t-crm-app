'use client'

// XERO-API.2 PR 2 — searchable dropdown over cached Xero accounts.
//
// One-shot fetch on first mount, filtered client-side as the user
// types. The cache typically has 50-200 EXPENSE accounts which is
// small enough to ship in one payload and gives an instant
// keystroke response — no debounced server round-trips needed.
//
// Empty state: when the cache is empty OR stale (>30d), we show a
// nudge with a link to the Integrations hub's Xero drawer for the location
// (INTEGONE.1) so the bookkeeper can press Refresh on the Xero card.
//
// Output shape: passes back the full account row so the caller can
// store xero_account_id + display the code+name as the rendered
// label.

import { useState, useEffect, useRef, useMemo } from 'react'
import { ChevronDown, Search, AlertTriangle } from 'lucide-react'
import { FIELD } from '@/components/contact/profile-ui'
import { hubManageHref } from '@/lib/integrations-hub-links'

// Abort the cache fetch if it hangs — a never-settling request would
// otherwise strand the picker on "Loading…" with no way to recover.
const REQUEST_TIMEOUT_MS = 12000

export default function XeroAccountPicker({ locationId, value, onChange, label = 'Xero account' }) {
  const [accounts, setAccounts] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [stale, setStale] = useState(false)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const wrapRef = useRef(null)

  // Fetch once per location_id mount.
  useEffect(() => {
    if (!locationId) { setLoading(false); return }
    let cancelled = false
    const controller = new AbortController()
    const abortTimer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    setLoading(true)
    setError(null)
    fetch(`/api/locations/${locationId}/xero/accounts?type=SPEND`, { signal: controller.signal })
      .then((r) => r.json())
      .then((j) => {
        if (cancelled) return
        if (!j.success) {
          setError(j.error || 'The accounts could not be loaded. Reopen this invoice to try again.')
          setAccounts([])
        } else {
          setAccounts(j.accounts || [])
          setStale(!!j.stale)
        }
      })
      .catch((e) => {
        if (cancelled) return
        setError(e?.name === 'AbortError'
          ? 'Loading accounts timed out. Reopen this invoice to try again.'
          : 'The accounts could not be loaded. Reopen this invoice to try again.')
      })
      .finally(() => { clearTimeout(abortTimer); if (!cancelled) setLoading(false) })
    return () => { cancelled = true; clearTimeout(abortTimer); controller.abort() }
  }, [locationId])

  // Close when clicking outside the popover.
  useEffect(() => {
    if (!open) return
    const onClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [open])

  const selected = useMemo(
    () => accounts.find((a) => a.xero_account_id === value) || null,
    [accounts, value]
  )

  // Cheap client-side substring filter on code + name.
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return accounts.slice(0, 50)
    return accounts.filter((a) => {
      const code = (a.code || '').toLowerCase()
      const name = (a.name || '').toLowerCase()
      return code.includes(q) || name.includes(q)
    }).slice(0, 50)
  }, [accounts, query])

  const buttonLabel = selected
    ? `${selected.code ? selected.code + ' · ' : ''}${selected.name}`
    : (loading ? 'Loading…' : error ? 'Accounts not loaded' : (accounts.length === 0 ? 'No accounts cached' : 'Pick an account…'))

  return (
    <div className="block" ref={wrapRef}>
      <span className="block text-sm font-medium text-un1t-text">{label}</span>
      <div className="relative mt-1">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={`${label}: ${buttonLabel}`}
          className={`${FIELD} inline-flex items-center justify-between gap-2 text-left`}
        >
          <span className={`min-w-0 truncate ${selected ? '' : 'text-un1t-subtle'}`}>{buttonLabel}</span>
          <ChevronDown size={14} className="shrink-0 text-un1t-subtle" />
        </button>

        {open && (
          <div className="absolute z-20 mt-1 flex max-h-72 w-full flex-col overflow-hidden rounded-lg border border-un1t-border bg-un1t-bg shadow-lg">
            <div className="flex items-center gap-2 border-b border-un1t-border px-3 max-md:min-h-[44px]">
              <Search size={14} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
              <input
                autoFocus
                aria-label="Search accounts by code or name"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search code or name…"
                className="min-w-0 flex-1 bg-transparent py-2 text-sm text-un1t-text placeholder:text-un1t-muted focus:outline-none"
              />
            </div>
            {error && (
              <div className="px-3 py-2 text-sm text-un1t-danger" role="alert">{error}</div>
            )}
            {!error && accounts.length === 0 && !loading && (
              <div className="px-3 py-2 text-sm text-un1t-subtle">
                No accounts cached. Press <strong>Refresh</strong> on the Xero card in
                {' '}<a className="underline" href={hubManageHref(locationId, 'xero')} target="_blank" rel="noreferrer">Settings → Integrations</a>.
              </div>
            )}
            {!error && filtered.length === 0 && query && (
              <div className="px-3 py-2 text-sm text-un1t-subtle">No matches for &ldquo;{query}&rdquo;.</div>
            )}
            <ul className="overflow-y-auto">
              {filtered.map((a) => (
                <li key={a.xero_account_id}>
                  <button
                    type="button"
                    onClick={() => {
                      onChange?.(a.xero_account_id, a)
                      setOpen(false)
                      setQuery('')
                    }}
                    className={`w-full px-3 py-2 text-left text-sm hover:bg-un1t-control max-md:min-h-[44px] ${selected?.xero_account_id === a.xero_account_id ? 'bg-un1t-selected' : ''}`}
                  >
                    <div className="text-un1t-text">
                      {a.code && <span className="text-un1t-subtle mr-1">{a.code}</span>}
                      {a.name}
                    </div>
                    {a.tax_type && (
                      <div className="text-un1t-subtle">Tax: {a.tax_type}</div>
                    )}
                  </button>
                </li>
              ))}
            </ul>
            {stale && accounts.length > 0 && (
              <div className="flex items-center gap-1.5 border-t border-un1t-border px-3 py-2 text-sm text-tone-apricot-ink">
                <AlertTriangle size={14} className="shrink-0" aria-hidden="true" /> This list is over 30 days old. Refresh it in Settings.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
