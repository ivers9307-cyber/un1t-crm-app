'use client'

// INBOXFOLLOW.2 — "Snooze" in a thread header, shared by the WhatsApp and
// Instagram threads. A snoozed thread leaves Needs reply and waits until the
// chosen time (shared/inbox-queues.js). Closed: a Snooze button. Open: an
// optional note, four presets, and a date and time of your own. Snoozed: "Snoozed
// until … · Unsnooze". A snooze that has run out but is still set shows "Snooze
// ended · Dismiss" beside the Snooze button; Dismiss clears it like Unsnooze.
//
// Every clock time is the STUDIO's (the `zone` prop, locations.timezone), never
// the browser's: presets come from shared/inbox-snooze, and the custom field's
// wall-clock value is turned into an instant with zonedWallClockToInstant.
// A refusal shows the route's reason under the control; nothing is assumed saved.

import { useEffect, useRef, useState } from 'react'
import { Clock } from 'lucide-react'
import { Button } from '@/components/ui'
import { HEADER_BUTTON, HEADER_WORD, INPUT, POPOVER, TOUCH } from './styles'
import { isSnoozed, snoozeEnded } from '@/lib/inbox-queues'
import { resolveZone, zonedWallClockToInstant } from '@/lib/location-time'
import { snoozeUntilLabel } from '@shared/inbox-row-text'
import { snoozePresets, SNOOZE_NOTE_MAX } from '@shared/inbox-snooze'

const SAVE_FAILED = 'Could not change the snooze. Try again.'
const PICK_TIME = 'Pick a date and a time.'

const ENDPOINT = {
  wa: (id) => `/api/whatsapp/conversations/${id}/snooze`,
  ig: (id) => `/api/instagram/conversations/${id}/snooze`,
}

export default function SnoozeControl({ channel, conversation, zone, onChanged }) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [custom, setCustom] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const studioZone = resolveZone(zone)
  const buildUrl = ENDPOINT[channel]
  const snoozed = isSnoozed(conversation)
  // The time has passed but the snooze is still on the row: offer to dismiss it.
  const ended = !snoozed && snoozeEnded(conversation)
  const rootRef = useRef(null)

  // Open: Escape closes it and puts focus back on the Snooze button; a press
  // outside the control closes it (focus stays where the person clicked).
  useEffect(() => {
    if (!open) return undefined
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      rootRef.current?.querySelector('button[aria-expanded]')?.focus()
    }
    const onMouseDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('mousedown', onMouseDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('mousedown', onMouseDown)
    }
  }, [open])

  async function send(until) {
    if (busy || !conversation?.id || !buildUrl) return
    setBusy(true)
    setError(null)
    try {
      // seen_last_message_at: the route refuses if a customer message landed
      // after the one on screen, so a snooze cannot bury it.
      const body = until === null
        ? { until: null }
        : { until, note, seen_last_message_at: conversation.last_message_at ?? null }
      const res = await fetch(buildUrl(conversation.id), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data?.success) {
        setOpen(false)
        setNote('')
        setCustom('')
        onChanged?.()
      } else {
        setError(data?.error || SAVE_FAILED)
        // A refused snooze (409: a newer message) refreshes the thread so the
        // retry carries the fresh last_message_at; the popover stays open.
        if (res.status === 409) onChanged?.()
      }
    } catch {
      setError(SAVE_FAILED)
    } finally {
      setBusy(false)
    }
  }

  function snoozeToCustom() {
    // <input type="datetime-local"> gives 'YYYY-MM-DDTHH:mm', no zone: read it
    // as the studio's wall clock.
    const [date, time] = custom.split('T')
    const ms = date && time ? zonedWallClockToInstant(date, time, studioZone) : null
    if (ms === null) { setError(PICK_TIME); return }
    send(new Date(ms).toISOString())
  }

  const presets = open ? snoozePresets(Date.now(), studioZone) : []

  return (
    <div ref={rootRef} className="relative flex min-w-0 flex-col items-end gap-1 max-md:items-start">
      {snoozed ? (
        <div className="flex items-center gap-1.5 text-sm text-un1t-subtle" data-testid="snoozed-state">
          <Clock size={16} aria-hidden="true" />
          <span>
            Snoozed until {snoozeUntilLabel(conversation.snoozed_until, studioZone)}
            {conversation.snooze_note ? ` · ${conversation.snooze_note}` : ''}
          </span>
          <Button type="button" variant="ghost" size="sm" loading={busy} onClick={() => send(null)} className={TOUCH}>Unsnooze</Button>
        </div>
      ) : (
        <div className="flex items-center gap-1.5">
          {ended && (
            <div className="flex items-center gap-1.5 text-sm text-un1t-subtle" data-testid="snooze-ended">
              <span>Snooze ended{conversation.snooze_note ? ` · ${conversation.snooze_note}` : ''}</span>
              <Button type="button" variant="ghost" size="sm" loading={busy} onClick={() => send(null)} className={TOUCH}>Dismiss</Button>
            </div>
          )}
          <Button type="button" variant="secondary" size="sm" icon={Clock} aria-expanded={open} onClick={() => { setOpen(o => !o); setError(null) }} className={HEADER_BUTTON}>
            <span className={HEADER_WORD}>Snooze</span>
          </Button>
        </div>
      )}

      {open && !snoozed && (
        <div role="group" aria-label="Snooze this conversation" className={`${POPOVER} w-80 space-y-3 rounded-xl border border-un1t-border bg-un1t-bg p-4 shadow-lg`}>
          <label className="block text-sm font-semibold text-un1t-text">
            Note (optional)
            <input
              type="text"
              value={note}
              maxLength={SNOOZE_NOTE_MAX}
              onChange={e => setNote(e.target.value)}
              placeholder="e.g. waiting on the quote"
              className={`${INPUT} mt-1 font-normal`}
            />
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            {presets.map(p => (
              <Button key={p.key} type="button" variant="secondary" size="sm" disabled={busy} onClick={() => send(p.untilIso)} className={TOUCH}>
                {p.label}
              </Button>
            ))}
          </div>
          <label className="block text-sm font-semibold text-un1t-text">
            Or pick a time (studio time)
            <input
              type="datetime-local"
              value={custom}
              onChange={e => setCustom(e.target.value)}
              className={`${INPUT} mt-1 font-normal`}
            />
          </label>
          <Button type="button" size="sm" loading={busy} onClick={snoozeToCustom} className={TOUCH}>Snooze until then</Button>
        </div>
      )}

      {error && <p role="alert" className="max-w-xs text-xs font-semibold text-un1t-danger md:text-right">{error}</p>}
    </div>
  )
}
