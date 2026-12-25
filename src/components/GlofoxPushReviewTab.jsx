'use client'

// GLOFOX3.6 — Review tab on /settings/glofox-import (ADMIN.2h Task 1
// moved it out of /admin). Shows
// glofox_push_events rows where status ∈ {failed, needs_review}
// AND reviewed_at IS NULL. Per-row actions: retry, dismiss,
// jump-to-contact.
//
// Lazy-loads on mount so the parent page render isn't blocked.
// Master only at the page level (the page's own gate + the API).

import { useEffect, useState, useCallback } from 'react'
import Link from 'next/link'
import { RefreshCw, Check, ExternalLink } from 'lucide-react'
import { Button, EmptyState, Loading, Tag } from '@/components/ui'
import NoteStrip from './NoteStrip'
import LoadProblem from './maintenance/LoadProblem'
import { TEXT_LINK } from './field-classes'
import { changeProblem, readProblem } from './money/answers'
import { LIST, ROW, ROW_WORDS, ROW_ACTIONS } from './requests/row-styles'

const STATUS_TAG = {
  failed: { label: 'Failed', tone: 'rose' },
  needs_review: { label: 'Needs review', tone: 'apricot' },
}

const SOURCE_LABEL = {
  booking_form:       'Booking form',
  event_registration: 'Event registration',
  manual_button:      'Manual button',
  dup_check:          'Dup-check (on contact create)',
  cron:               'Background cron',
}

const NOT_KNOWN = {
  retry: 'No answer came back, so it is not known whether the retry went through. Open the contact to see whether they are linked to Glofox before trying again.',
  dismiss: 'No answer came back, so it is not known whether this was marked reviewed. Reload the page to check.',
}

function relativeTime(iso) {
  if (!iso) return ''
  const ms = Date.now() - new Date(iso).getTime()
  if (!Number.isFinite(ms) || ms < 0) return ''
  const days = Math.floor(ms / 86_400_000)
  if (days < 1) {
    const hours = Math.floor(ms / 3_600_000)
    if (hours < 1) {
      const mins = Math.floor(ms / 60_000)
      return mins < 1 ? 'just now' : `${mins}m ago`
    }
    return `${hours}h ago`
  }
  if (days < 30) return `${days}d ago`
  const months = Math.floor(days / 30.44)
  return `${months}mo ago`
}

export default function GlofoxPushReviewTab() {
  const [events, setEvents] = useState(null) // null = loading
  const [error, setError] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [actionResult, setActionResult] = useState(null) // {eventId, kind, text}

  const load = useCallback(async () => {
    setError(null)
    try {
      const r = await fetch('/api/admin/glofox-push-events?limit=100')
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setError(j.error || `Load failed (${r.status})`)
        setEvents([])
        return
      }
      setEvents(j.events || [])
    } catch (e) {
      setError(readProblem(e, 'the push events'))
      setEvents([])
    }
  }, [])

  useEffect(() => { load() }, [load])

  async function retry(ev) {
    setBusyId(ev.id)
    setActionResult(null)
    try {
      const r = await fetch(`/api/admin/glofox-push-events/${ev.id}/retry`, { method: 'POST' })
      const j = await r.json()
      if (!r.ok && r.status >= 500) {
        setActionResult({ eventId: ev.id, kind: 'error', text: j.error || `Retry failed (${r.status})` })
      } else if (j.result?.status) {
        setActionResult({
          eventId: ev.id,
          kind: j.result.status === 'failed' ? 'error' : 'ok',
          text: `Retry → ${j.result.status}${j.result.error ? `: ${j.result.error}` : ''}`,
        })
      } else {
        setActionResult({ eventId: ev.id, kind: 'ok', text: 'Retry submitted.' })
      }
      await load() // refresh the list — the old row is now reviewed_at != null
    } catch (e) {
      setActionResult({ eventId: ev.id, kind: 'error', text: changeProblem(e, NOT_KNOWN.retry) })
    } finally {
      setBusyId(null)
    }
  }

  async function dismiss(ev) {
    setBusyId(ev.id)
    setActionResult(null)
    try {
      const r = await fetch(`/api/admin/glofox-push-events/${ev.id}/dismiss`, { method: 'POST' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setActionResult({ eventId: ev.id, kind: 'error', text: j.error || `Dismiss failed (${r.status})` })
        return
      }
      setActionResult({ eventId: ev.id, kind: 'ok', text: 'Marked reviewed.' })
      await load()
    } catch (e) {
      setActionResult({ eventId: ev.id, kind: 'error', text: changeProblem(e, NOT_KNOWN.dismiss) })
    } finally {
      setBusyId(null)
    }
  }

  // The note about a row that has left the list: it would vanish with the row.
  const goneResult = actionResult && events && !events.some((ev) => ev.id === actionResult.eventId) ? actionResult : null

  if (events === null) return <Loading label="Loading push events…" />
  if (error) return <LoadProblem what="The push events could not be loaded." detail={error} onRetry={load} />
  if (events.length === 0) {
    return (
      <>
        {goneResult && <Outcome result={goneResult} />}
        <EmptyState icon={<Check size={24} />} title="All clear" description="No failed or needs-review pushes outstanding." />
      </>
    )
  }

  return (
    <div className="space-y-4">
      <p className="max-w-prose text-sm text-un1t-subtle">
        Showing the {events.length} most recent push event{events.length === 1 ? '' : 's'} needing review.
        Retry re-runs the same push (search-and-link for dup-check rows, search-or-create-with-trial for the rest).
        Mark reviewed clears the row without retrying: use it for cases you fixed in Glofox directly.
      </p>
      {goneResult && <Outcome result={goneResult} />}

      <ul className={LIST}>
        {events.map((ev) => {
          const tag = STATUS_TAG[ev.status] || { label: ev.status.replace('_', ' '), tone: 'neutral' }
          const c = ev.contacts
          const contactLabel = c
            ? (c.name || c.email || `Contact ${ev.contact_id?.slice(0, 8)}`)
            : `Contact ${ev.contact_id?.slice(0, 8) || 'unknown'}`
          const isBusy = busyId === ev.id

          return (
            <li key={ev.id} className={ROW}>
              <div className={ROW_WORDS}>
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-un1t-text green:text-[15px]">
                  <span className="min-w-0 break-words">
                    {contactLabel}
                    {c?.email && c.name && <span className="font-normal text-un1t-subtle"> · {c.email}</span>}
                  </span>
                  <Tag tone={tag.tone}>{tag.label}</Tag>
                </p>
                <p className="text-sm text-un1t-subtle">
                  {SOURCE_LABEL[ev.source] || ev.source}
                  {' · '}
                  {relativeTime(ev.created_at)}
                </p>
                {ev.error_message && (
                  <p className="whitespace-pre-wrap break-words text-sm text-un1t-subtle">{ev.error_message}</p>
                )}
                {ev.glofox_member_id && (
                  <p className="break-all text-sm text-un1t-subtle">Glofox ID: {ev.glofox_member_id}</p>
                )}
                {actionResult?.eventId === ev.id && <Outcome result={actionResult} />}
              </div>
              <div className={ROW_ACTIONS}>
                {ev.contact_id && (
                  <Link href={`/contacts/${ev.contact_id}`} className={`inline-flex items-center gap-1 px-2 text-sm max-md:min-h-[44px] ${TEXT_LINK}`}>
                    Contact <ExternalLink size={14} aria-hidden="true" />
                  </Link>
                )}
                <Button type="button" size="sm" variant="secondary" icon={RefreshCw} loading={isBusy} onClick={() => retry(ev)}>Retry</Button>
                <Button type="button" size="sm" variant="secondary" icon={Check} disabled={isBusy} onClick={() => dismiss(ev)}>Mark reviewed</Button>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** What a press did, in words. */
function Outcome({ result }) {
  if (result.kind === 'error') return <NoteStrip>{result.text}</NoteStrip>
  return <p role="status" className="text-sm font-medium text-tone-mint-ink">{result.text}</p>
}
