'use client'

// TVDATE.1 — the dated-image pieces of the web TV admin, kept beside TVAdmin.jsx:
// the short address, the "Coming up" list and the Now / On a date choice in the
// push window. A dated image shows on its day until a person pushes or clears
// that TV (the server stamps it replaced); this file only asks and displays.

import { useState, useEffect, useCallback, useRef } from 'react'
import { Copy, Check, X, CalendarClock } from 'lucide-react'
import { tvRequest, tvAdminPaths } from '@/lib/tv-admin-client'

/**
 * 'YYYY-MM-DD' -> "Tue 1 Dec". Built and formatted in UTC from the string's own
 * numbers, so the browser's zone can never move the day.
 * @param {string} ymd
 */
export function formatScheduleDate(ymd) {
  const [y, m, d] = ymd.split('-').map(Number)
  const parts = new Intl.DateTimeFormat('en-IE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
    .formatToParts(new Date(Date.UTC(y, m - 1, d)))
  const get = (t) => parts.find((p) => p.type === t)?.value
  return `${get('weekday')} ${get('day')} ${get('month')}`
}

const VISIBLE_REFETCH_MIN_MS = 30_000

/**
 * Call `refetch` when the window becomes visible again, at most once per 30 s,
 * so "On now" and "Today" do not go stale across midnight or after an action
 * taken elsewhere. The listener is removed on unmount.
 * @param {() => unknown} refetch
 */
export function useRefetchOnVisible(refetch) {
  const lastRef = useRef(0)
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return
      const now = Date.now()
      if (now - lastRef.current < VISIBLE_REFETCH_MIN_MS) return
      lastRef.current = now
      refetch()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [refetch])
}

/**
 * One TV's dated images: `today` is the studio's own date (not the browser's).
 * Loads on mount; call `reload` after anything that changes the schedule.
 * @param {string} displayId
 * @param {(msg: string | null) => void} onError
 */
export function useTvSchedule(displayId, onError) {
  const [schedule, setSchedule] = useState({ today: null, entries: [] })

  const reload = useCallback(async () => {
    const r = await tvRequest(tvAdminPaths.schedule(displayId))
    if (!r.ok) { onError(r.error); return }
    setSchedule({ today: r.data?.today ?? null, entries: r.data?.entries ?? [] })
  }, [displayId, onError])

  useEffect(() => { reload() }, [reload])
  useRefetchOnVisible(reload)

  return { ...schedule, reload }
}

// ── Address ──────────────────────────────────────────────────────

/** The short address (large, copyable) with the long one under a disclosure. */
export function TvAddress({ shortCode, longUrl }) {
  const [copied, setCopied] = useState(null)
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const shortUrl = shortCode ? `${origin}/tv/${shortCode}` : null

  function copy(which, text) {
    navigator.clipboard?.writeText(text)
    setCopied(which)
    setTimeout(() => setCopied(null), 1500)
  }

  const copyButton = (which, text) => (
    <button
      type="button"
      onClick={() => copy(which, text)}
      className="inline-flex items-center gap-1 text-xs text-un1t-subtle hover:text-un1t-text px-2 py-1 rounded border border-un1t-border"
      title="Copy URL"
    >
      {copied === which ? <Check size={12} className="text-emerald-700" /> : <Copy size={12} />}
      {copied === which ? 'Copied' : 'Copy'}
    </button>
  )

  return (
    <div className="mt-2 max-w-full">
      {shortUrl && (
        <div className="flex items-center gap-2">
          <code className="text-base font-semibold text-un1t-text bg-un1t-bg border border-un1t-border rounded px-3 py-1.5 flex-1 truncate">{shortUrl}</code>
          {copyButton('short', shortUrl)}
        </div>
      )}
      <details className="mt-2" open={!shortUrl}>
        <summary className="text-xs text-un1t-muted cursor-pointer">Show long address</summary>
        <div className="mt-1 flex items-center gap-2">
          <code className="text-[11px] text-un1t-subtle bg-un1t-bg border border-un1t-border rounded px-2 py-1 flex-1 truncate">{longUrl}</code>
          {copyButton('long', longUrl)}
        </div>
      </details>
    </div>
  )
}

// ── Coming up ────────────────────────────────────────────────────

/**
 * The dated images queued for this TV, today first. `onRemove(entry)` asks the
 * caller to confirm and delete.
 */
export function ComingUp({ today, entries, onRemove }) {
  return (
    <div className="mt-3">
      <div className="text-xs text-un1t-muted uppercase tracking-wide inline-flex items-center gap-1.5">
        <CalendarClock size={12} /> Coming up
      </div>
      {entries.length === 0 ? (
        <p className="text-xs text-un1t-muted mt-1">Nothing scheduled.</p>
      ) : (
        <ul className="mt-1.5 space-y-1.5">
          {entries.map((e) => {
            const isToday = e.show_on === today
            return (
              <li key={e.id} className="flex items-center gap-3">
                <div className="w-16 aspect-video rounded overflow-hidden bg-black border border-un1t-border shrink-0">
                  <img src={e.image_url} alt="" className="w-full h-full object-cover" />
                </div>
                <div className="min-w-0 flex-1 text-xs">
                  <span className="text-un1t-text font-medium">{isToday ? 'Today' : formatScheduleDate(e.show_on)}</span>
                  {e.label && <span className="text-un1t-subtle"> · {e.label}</span>}
                  {isToday && e.overridden_at && (
                    <span className="ml-2 text-[10px] bg-amber-500/10 text-amber-700 rounded px-1.5 py-0.5">replaced by a manual push</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onRemove(e)}
                  title="Remove"
                  className="text-un1t-subtle hover:text-un1t-text border border-un1t-border rounded p-1"
                >
                  <X size={12} />
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

// ── Now / On a date ──────────────────────────────────────────────

/** The push window's "when" choice for a photo; `today` is the studio's date. */
export function WhenChoice({ when, onWhen, date, onDate, today }) {
  const tab = (key, label) => (
    <button
      type="button"
      onClick={() => onWhen(key)}
      className={`text-xs px-3 py-1.5 ${when === key ? 'bg-un1t-border text-un1t-text' : 'text-un1t-subtle hover:bg-un1t-border/30'}`}
    >
      {label}
    </button>
  )
  return (
    <div className="px-4 pb-3">
      <div className="inline-flex border border-un1t-border rounded-md overflow-hidden">
        {tab('now', 'Now')}
        {tab('date', 'On a date')}
      </div>
      {when === 'date' && (
        <div className="mt-2">
          <label className="block">
            <span className="block text-xs text-un1t-subtle mb-1">Date</span>
            <input
            type="date"
            value={date}
            min={today || undefined}
            onChange={(e) => onDate(e.target.value)}
            className="bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text focus:outline-none focus:border-un1t-muted"
          />
          </label>
          <p className="text-[11px] text-un1t-muted mt-1">Shows all day on that date, until someone pushes or clears the TV.</p>
        </div>
      )}
    </div>
  )
}
