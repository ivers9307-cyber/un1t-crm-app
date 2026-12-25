'use client'

// HOST-PORTAL.3 — staff review queue for host self-serve events.
//
// Client component mounted on /settings/hosts. On mount it fetches the org's
// host events awaiting review (GET /api/hosts/pending-events) and lets a
// Manager+ approve (→ published) or reject (→ rejected + reason) each one via
// POST /api/events/[id]/review. Built on the shared components/ui primitives;
// the section header count doubles as the "pending review" badge.
//
// HOSTAUTOPUB.1 — hosts now publish with no approval, so nothing new lands
// here: the queue only drains rows left in pending_review from before (the
// host can also publish one themselves). With none left the card is hidden.

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { Check, X } from 'lucide-react'
import { Button, Field, Loading, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import LoadProblem from '@/components/maintenance/LoadProblem'
import { TEXT_LINK } from '@/components/field-classes'
import { readProblem } from '@/components/money/answers'
import { LIST } from '@/components/requests/row-styles'
import { fmtEuro } from './host/values'
import { read, send, problem } from './host/requests'
import { ACTIONS, FULL } from './host/parts'

// The event's waves are joined unordered — surface the earliest one so the
// operator sees the first start time + its capacity at a glance.
function firstWave(waves) {
  if (!Array.isArray(waves) || waves.length === 0) return null
  return [...waves].sort((a, b) => (a.start_time || '').localeCompare(b.start_time || ''))[0]
}

function ReviewItem({ event, onReviewed }) {
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(null) // 'approve' | 'reject' | null
  const [error, setError] = useState(null)

  const wave = firstWave(event.race_waves)

  async function submit(action, body) {
    if (busy) return
    setBusy(action)
    setError(null)
    try {
      // PUBLISHCHECK.1 — a blocked approval's `error` carries its reasons.
      await send(`/api/events/${event.id}/review`, { body })
      onReviewed(event.id)
    } catch (e) {
      setError(problem(e, 'Reload the page to see whether it is still waiting.'))
      setBusy(null)
    }
  }

  function approve() {
    submit('approve', { action: 'approve' })
  }

  function confirmReject() {
    if (!reason.trim()) {
      setError('A reason is required to reject.')
      return
    }
    submit('reject', { action: 'reject', reason: reason.trim() })
  }

  const facts = [
    ['Date', event.race_date || 'No date set'],
    ['Venue', event.venue_name || 'No venue'],
    // SHELLYEVENTS.1 — a studio link keeps that studio's timers on for the event.
    ['Held at', event.venue_studio?.name || 'Not one of our studios'],
    ['Price', fmtEuro(event.non_member_fee_cents)],
    ...(wave ? [['First start', (wave.start_time || '').slice(0, 5) || '—'], ['Places', wave.capacity ?? '—']] : []),
  ]

  return (
    <li className="space-y-3 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-sm font-semibold text-un1t-text green:text-[15px]">{event.name || 'Untitled event'}</p>
          <p className="text-sm text-un1t-subtle">by {event.host_name}</p>
        </div>
        <Tag tone="apricot">Pending review</Tag>
      </div>

      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        {facts.map(([term, value]) => (
          <div key={term} className="flex gap-2">
            <dt className="w-20 shrink-0 text-un1t-subtle">{term}</dt>
            <dd className="min-w-0 break-words text-un1t-text">{value}</dd>
          </div>
        ))}
      </dl>

      {event.description && <p className="line-clamp-3 max-w-prose text-sm text-un1t-subtle">{event.description}</p>}

      {error && <NoteStrip>{error}</NoteStrip>}

      {rejecting ? (
        <div className="space-y-3">
          <Field id={`reject-${event.id}`} label="Why it is rejected" hint="The host sees this." required>
            {(p) => (
              <textarea {...p} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={2000} className={FULL} />
            )}
          </Field>
          <div className={ACTIONS}>
            <Button type="button" variant="danger" icon={X} loading={busy === 'reject'} onClick={confirmReject} disabled={!reason.trim()}>
              Confirm reject
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => { setRejecting(false); setReason(''); setError(null) }}
              disabled={busy === 'reject'}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className={ACTIONS}>
          <Button type="button" icon={Check} loading={busy === 'approve'} onClick={approve}>Approve &amp; publish</Button>
          <Button type="button" variant="secondary" icon={X} onClick={() => { setRejecting(true); setError(null) }} disabled={!!busy}>
            Reject
          </Button>
          {/* SHELLYEVENTS.2 — staff can set the studio it is held at on the
              event's own edit page. */}
          <Link href={`/events/${event.id}/edit`} className={`inline-flex items-center px-1 text-sm max-md:min-h-[44px] ${TEXT_LINK}`}>
            Edit event (set the studio)
          </Link>
        </div>
      )}
    </li>
  )
}

export default function HostEventReviewQueue() {
  const [events, setEvents] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const data = await read('/api/hosts/pending-events')
      setEvents(Array.isArray(data) ? data : [])
    } catch (e) {
      setLoadError(readProblem(e, 'the events waiting for review'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  // Drop the reviewed event from the list — its badge count falls with it.
  const removeEvent = useCallback((id) => {
    setEvents((prev) => prev.filter((e) => e.id !== id))
  }, [])

  const title = loading || loadError ? 'Pending review' : `Pending review (${events.length})`

  // HOSTAUTOPUB.1 — nothing new arrives; hide the card once it is empty.
  if (!loading && !loadError && events.length === 0) return null

  return (
    <section className="mb-8 space-y-3">
      <h2 className="text-base font-semibold text-un1t-text green:text-lg green:font-bold">{title}</h2>
      {loading ? (
        <Loading inline label="Loading pending events…" />
      ) : loadError ? (
        <LoadProblem what="The events waiting for review could not be loaded." detail={loadError} onRetry={load} />
      ) : (
        <>
          <p className="max-w-prose text-sm text-un1t-subtle">
            Submitted before hosts could publish their own events. Approve or reject each, or leave it: the host can publish it themselves.
          </p>
          <ul className={LIST}>
            {events.map((e) => <ReviewItem key={e.id} event={e} onReviewed={removeEvent} />)}
          </ul>
        </>
      )}
    </section>
  )
}
