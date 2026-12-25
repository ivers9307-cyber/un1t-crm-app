'use client'

// PULSE-90.4 — the first-90-days journey lane on the /pulse hub.
//
// Fetches /api/pulse/journey (the pulse_admin-gated, location-scoped lane
// from loadJourneyLane) and renders it worst-first: member name (→ profile),
// joined date, day X / windowDays, attended / target, a status chip, last
// attended, and the last coach touch. "Log touch" POSTs to
// /api/pulse/journey/touch and refreshes the lane so the touch column
// updates.
//
// Status tags: on track and completed mint, behind apricot, at risk rose,
// expired neutral (window over: nothing to intervene on).

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Users } from 'lucide-react'
import { Button, EmptyState, Loading, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { formatLastSeen } from '@/lib/person-view'

const STATUS_META = {
  on_track:  { label: 'On track', tone: 'mint' },
  completed: { label: 'Completed', tone: 'mint' },
  behind:    { label: 'Behind', tone: 'apricot' },
  at_risk:   { label: 'At risk', tone: 'rose' },
  expired:   { label: 'Window over', tone: 'neutral' },
}

function statusMeta(status) {
  return STATUS_META[status] || { label: status || '—', tone: 'neutral' }
}

export default function JourneyLane() {
  const router = useRouter()

  const [state, setState] = useState({ status: 'loading', config: null, lane: [], error: null })
  const [touching, setTouching] = useState(null) // contactId currently being logged
  const [touchError, setTouchError] = useState(null)

  const load = useCallback(async () => {
    setTouchError(null)
    try {
      const res = await fetch('/api/pulse/journey')
      const json = await res.json()
      if (!res.ok || json.success === false) {
        if (res.status === 401 || res.status === 403) {
          router.replace('/dashboard')
          return
        }
        setState({ status: 'error', config: null, lane: [], error: json.error || `Failed to load (${res.status})` })
        return
      }
      setState({
        status: 'ready',
        config: json.data?.config || null,
        lane: json.data?.lane || [],
        error: null,
      })
    } catch (e) {
      setState({ status: 'error', config: null, lane: [], error: e.message || 'Network error' })
    }
  }, [router])

  useEffect(() => { load() }, [load])

  const logTouch = useCallback(async (contactId) => {
    setTouchError(null)
    setTouching(contactId)
    try {
      const res = await fetch('/api/pulse/journey/touch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact_id: contactId }),
      })
      const json = await res.json()
      if (!res.ok || json.success === false) {
        setTouchError(json.error || `Log failed (${res.status})`)
        return
      }
      // Re-fetch so the touch column reflects the new outreach.
      await load()
    } catch (e) {
      setTouchError(e.message || 'Network error')
    } finally {
      setTouching(null)
    }
  }, [load])

  if (state.status === 'loading') return <Loading label="Loading journey…" />

  if (state.status === 'error') {
    return (
      <NoteStrip>
        <p className="font-semibold">Could not load the journey</p>
        <p>{state.error}</p>
        <Button variant="secondary" size="sm" className="mt-2 max-md:h-11" onClick={load}>Try again</Button>
      </NoteStrip>
    )
  }

  const { config, lane } = state
  const windowDays = config?.windowDays ?? 42
  const target = config?.targetClasses ?? 9

  if (lane.length === 0) {
    return (
      <EmptyState
        icon={<Users size={28} aria-hidden="true" />}
        title="Nobody to pace just now"
        description={`No members are in their first ${windowDays} days right now.`}
      />
    )
  }

  return (
    <>
      {touchError && <NoteStrip className="mb-4">{touchError}</NoteStrip>}

      <ul className="divide-y divide-un1t-border border-y border-un1t-border">
        {lane.map((row) => {
          const meta = statusMeta(row.status)
          return (
            <li key={row.contactId} className="flex flex-col gap-2 py-3 text-sm md:flex-row md:items-center md:gap-4">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Link href={`/contacts/${row.contactId}`} className="break-words text-base font-semibold text-un1t-text hover:underline max-md:py-2">
                    {row.name}
                  </Link>
                  <Tag tone={meta.tone}>{meta.label}</Tag>
                </p>
                <p className="flex flex-wrap gap-x-3 text-un1t-subtle">
                  <span>Joined {formatLastSeen(row.joinedAt)}</span>
                  <span>Last attended {row.lastAttendedAt ? formatLastSeen(row.lastAttendedAt) : '—'}</span>
                  <span>Last touch {row.lastTouch?.at ? formatLastSeen(row.lastTouch.at) : '—'}</span>
                </p>
              </div>
              <p className="shrink-0 tabular-nums md:w-40 md:text-right">
                <span className="block font-semibold text-un1t-text">{row.attended} of {row.target ?? target} classes</span>
                <span className="text-un1t-subtle">Day {row.dayIndex} of {row.windowDays ?? windowDays}</span>
              </p>
              <Button variant="secondary" size="sm" className="shrink-0 self-start max-md:h-11 md:self-center" onClick={() => logTouch(row.contactId)} loading={touching === row.contactId}>
                Log touch
              </Button>
            </li>
          )
        })}
      </ul>
    </>
  )
}
