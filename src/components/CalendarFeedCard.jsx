'use client'

// ICSFEED.1 — /account: subscribe to your own published shifts.
//
// The link is shown ONCE, right after it is made (only its hash is stored,
// mig 632). Afterwards the card can say the link is on and when a calendar
// last fetched it, and offer a new link (the old one stops) or turning it off.
// Every URL comes from the server (calendarFeedUrls); nothing is built here.

import { useCallback, useEffect, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import NoteStrip from '@/components/NoteStrip'
import { Button } from '@/components/ui'
import { INPUT, TEXT_LINK } from '@/components/field-classes'
import { NOT_KNOWN } from '@/components/money/answers'
import { useAsk } from '@/components/use-ask'
import { ON_CARD, Panel } from './account/parts'
import { formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'

const ENDPOINT = '/api/me/calendar-feed'

// TZ.16 (D3 = A) — the feed is the person's own, so it reads in their active
// studio's zone (`timezone`, from the page), with the abbreviation only when
// the browser is elsewhere.
export function feedStamp(iso, zone, viewerZone = null) {
  const t = Date.parse(iso ?? '')
  if (!Number.isFinite(t)) return null
  return formatRecordTime(new Date(t), zone, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }, 'en-IE', viewerZone)
}

export default function CalendarFeedCard({ timezone = null }) {
  const viewerZone = useViewerZone()
  const [status, setStatus] = useState(null) // null while loading
  const [links, setLinks] = useState(null)   // { url, webcal_url, google_url } — only right after POST
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [copied, setCopied] = useState(false)
  const [ask, askDialog] = useAsk()

  const load = useCallback(async () => {
    try {
      const res = await fetch(ENDPOINT, { cache: 'no-store' })
      const body = await res.json()
      if (body.success) setStatus(body.data)
      else setError(body.error || 'Could not load your calendar link.')
    } catch {
      setError('Could not load your calendar link.')
    }
  }, [])

  useEffect(() => { load() }, [load])

  async function issue(replace) {
    if (replace && !(await ask({ title: 'Make a new link?', body: 'Calendars using your current link will stop updating.', confirmLabel: 'Make a new link' }))) return
    setBusy(true)
    setError(null)
    setCopied(false)
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ replace }),
      })
      const body = await res.json()
      if (!body.success) {
        setError(body.error || 'Could not make your calendar link.')
        if (res.status === 409) await load()
        return
      }
      setLinks(body.data)
      await load()
    } catch {
      setError(NOT_KNOWN)
    } finally {
      setBusy(false)
    }
  }

  async function turnOff() {
    if (!(await ask({ title: 'Turn off your calendar link?', body: 'Your calendar will stop getting your shifts.', confirmLabel: 'Turn off', danger: true }))) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(ENDPOINT, { method: 'DELETE' })
      const body = await res.json()
      if (!body.success) {
        setError(body.error || 'Could not turn off your calendar link.')
        return
      }
      setLinks(null)
      await load()
    } catch {
      setError(NOT_KNOWN)
    } finally {
      setBusy(false)
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(links.url)
      setCopied(true)
    } catch {
      setError('Copy failed. Select the link and copy it yourself.')
    }
  }

  const lastChecked = feedStamp(status?.last_fetched_at, timezone, viewerZone)

  return (
    <Panel
      title="Subscribe to my shifts"
      hint="Your published shifts at every studio, in Apple, Google or Outlook Calendar: two weeks back and eight weeks ahead. Your calendar app checks for changes on its own schedule (Google can take several hours). The link stops working if your account is deactivated."
    >
      {askDialog}
      {status?.active && (
        <p className="text-sm text-un1t-text">
          Your calendar link is on.{' '}
          {lastChecked
            ? `Last checked by your calendar ${lastChecked}.`
            : 'Your calendar has not checked it yet.'}
        </p>
      )}

      {links && (
        <div className="space-y-3">
          <NoteStrip tone="apricot">
            This link is shown once. Anyone who has it can see your shifts, so keep it to yourself.
            If you shared it by mistake, make a new link.
          </NoteStrip>
          <div className="flex gap-2">
            <input
              readOnly
              value={links.url}
              aria-label="Calendar link"
              onFocus={(e) => e.target.select()}
              className={`${INPUT} min-w-0 flex-1`}
            />
            <Button type="button" variant="secondary" className={ON_CARD} icon={copied ? Check : Copy} onClick={copy}>
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <div className="flex flex-wrap gap-x-5 text-sm">
            <a href={links.webcal_url} className={`inline-flex min-h-[44px] items-center md:min-h-0 ${TEXT_LINK}`}>Open in Apple Calendar or Outlook</a>
            <a href={links.google_url} target="_blank" rel="noopener noreferrer" className={`inline-flex min-h-[44px] items-center md:min-h-0 ${TEXT_LINK}`}>
              Add to Google Calendar
            </a>
          </div>
        </div>
      )}

      {error && <NoteStrip>{error}</NoteStrip>}

      {status && (
        <div className="flex flex-wrap gap-2">
          {status.active ? (
            <>
              <Button type="button" variant="secondary" className={ON_CARD} loading={busy} onClick={() => issue(true)}>Make a new link</Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={turnOff}>Turn off</Button>
            </>
          ) : (
            <Button type="button" loading={busy} onClick={() => issue(false)}>Get my calendar link</Button>
          )}
        </div>
      )}
    </Panel>
  )
}
