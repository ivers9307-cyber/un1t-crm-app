'use client'

// TVDATE.1 — the dated-image pieces of the web TV admin, kept beside TVAdmin.jsx:
// the short address, the "Coming up" list and the Now / On a date choice in the
// push window. A dated image shows on its day until a person pushes or clears
// that TV (the server stamps it replaced); this file only asks and displays.

import { useState, useEffect, useCallback, useRef, useSyncExternalStore } from 'react'
import { Copy, Check, X } from 'lucide-react'
import { Button, Field, Tag } from '@/components/ui'
import { INPUT, chipClasses } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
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

const never = () => () => {}
/** This site's address: empty while the server draws the page, so the two agree. */
export const useOrigin = () => useSyncExternalStore(never, () => window.location.origin, () => '')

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
  const [schedule, setSchedule] = useState({ today: null, entries: [], unread: false })

  const reload = useCallback(async () => {
    const r = await tvRequest(tvAdminPaths.schedule(displayId))
    // Never read, or read before: either way what we hold is not the answer.
    if (!r.ok) { onError(r.error); setSchedule((s) => ({ ...s, unread: true })); return }
    setSchedule({ today: r.data?.today ?? null, entries: r.data?.entries ?? [], unread: false })
  }, [displayId, onError])

  useEffect(() => { reload() }, [reload])
  useRefetchOnVisible(reload)

  return { ...schedule, reload }
}

// ── Address ──────────────────────────────────────────────────────

/** The short address (large, copyable) with the long one under a disclosure. */
export function TvAddress({ shortCode, longUrl }) {
  const [copied, setCopied] = useState(null)
  const origin = useOrigin()
  const shortUrl = shortCode ? `${origin}/tv/${shortCode}` : null

  function copy(which, text) {
    navigator.clipboard?.writeText(text)
    setCopied(which)
    setTimeout(() => setCopied(null), 1500)
  }

  const copyButton = (which, text) => (
    <Button
      variant="secondary"
      size="sm"
      className="max-md:h-11"
      icon={copied === which ? Check : Copy}
      onClick={() => copy(which, text)}
      title="Copy URL"
    >
      {copied === which ? 'Copied' : 'Copy'}
    </Button>
  )

  return (
    <div className="min-w-0 text-sm">
      <h3 className="mb-1 font-medium text-un1t-text">Address</h3>
      {shortUrl && (
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 break-all rounded-lg bg-un1t-control px-3 py-2 text-base font-semibold text-un1t-text">{shortUrl}</code>
          {copyButton('short', shortUrl)}
        </div>
      )}
      <details className="mt-1" open={!shortUrl}>
        <summary className="cursor-pointer py-1 text-un1t-subtle max-md:py-3">Show long address</summary>
        <div className="mt-1 flex items-center gap-2">
          <code className="min-w-0 flex-1 break-all rounded-lg bg-un1t-control px-3 py-2 text-un1t-text">{longUrl}</code>
          {copyButton('long', longUrl)}
        </div>
      </details>
    </div>
  )
}

// ── Coming up ────────────────────────────────────────────────────

/**
 * The dated images queued for this TV, today first. `onRemove(entry)` asks the
 * caller to confirm and delete. `unread`: the last read failed, so an empty list
 * is not known and a full one may be out of date.
 */
export function ComingUp({ today, entries, unread = false, onRetry, onRemove }) {
  return (
    <div className="min-w-0 text-sm">
      <h3 className="font-medium text-un1t-text">Coming up</h3>
      {unread && (
        <NoteStrip tone="apricot" className="mt-2">
          <p>{entries.length ? 'We couldn’t check this list again, so it may be out of date.' : 'We couldn’t read what is scheduled for this TV.'}</p>
          <Button variant="secondary" size="sm" className="mt-2 max-md:h-11" onClick={onRetry}>Try again</Button>
        </NoteStrip>
      )}
      {entries.length === 0 ? (
        !unread && <p className="mt-1 text-un1t-subtle">Nothing scheduled.</p>
      ) : (
        <ul className="mt-1 divide-y divide-un1t-border">
          {entries.map((e) => {
            const isToday = e.show_on === today
            return (
              <li key={e.id} className="flex items-center gap-3 py-2">
                <img src={e.image_url} alt="" className="aspect-video w-16 shrink-0 rounded-md bg-black object-cover" />
                <div className="min-w-0 flex-1 break-words">
                  <span className="font-semibold text-un1t-text">{isToday ? 'Today' : formatScheduleDate(e.show_on)}</span>
                  {e.label && <span className="text-un1t-subtle"> · {e.label}</span>}
                  {isToday && e.overridden_at && (
                    <span className="mt-1 block"><Tag tone="apricot">Replaced by a manual push</Tag></span>
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="max-md:h-11 max-md:w-11"
                  onClick={() => onRemove(e)}
                  title="Remove"
                  aria-label={`Remove the image for ${isToday ? 'today' : formatScheduleDate(e.show_on)}`}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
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
    <button type="button" onClick={() => onWhen(key)} aria-pressed={when === key} className={chipClasses(when === key)}>
      {label}
    </button>
  )
  return (
    <div className="space-y-3">
      <div role="group" aria-label="When to show it" className="flex gap-2">
        {tab('now', 'Now')}
        {tab('date', 'On a date')}
      </div>
      {when === 'date' && (
        <Field id="tv-show-on" label="Date" hint="Shows all day on that date, until someone pushes or clears the TV.">
          {(props) => (
            <input
              {...props}
              type="date"
              value={date}
              min={today || undefined}
              onChange={(e) => onDate(e.target.value)}
              className={`${INPUT} w-full sm:w-auto`}
            />
          )}
        </Field>
      )}
    </div>
  )
}
