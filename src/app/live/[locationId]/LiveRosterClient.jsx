'use client'

// UN1TBOOK.13 — the roster-only /live view, for staff who hold `class_roster`
// but not `studio_management`. Polls /api/live/[locationId]/roster every 15 s
// and renders the who's-coming list and nothing else: no heart-rate grid, no
// straps, no pairing, no Detected tab, no test mode, no TV link. The full board
// (LiveClassClient) stays behind `studio_management`.
//
// Staff-facing copy, so the strings are hard-coded.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Button, Loading, PageHeader } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import ClassRosterPanel from './ClassRosterPanel'

const POLL_MS = 15_000

// `timeZone` is accepted for parity with LiveClassClient; the list has no
// clock of its own, so nothing here reads it yet.
export default function LiveRosterClient({ locationId, locationName }) {
  const [data, setData] = useState(null) // { occurrence, roster }
  const [error, setError] = useState(null)

  useEffect(() => {
    let cancelled = false
    let handle
    async function load() {
      try {
        const res = await fetch(`/api/live/${locationId}/roster`, { cache: 'no-store' })
        const json = await res.json()
        if (!res.ok || !json.ok) throw new Error(json.error || 'Roster fetch failed')
        if (cancelled) return
        setData({
          occurrence: json.occurrence || null,
          roster: json.roster || [],
        })
        setError(null)
      } catch (e) {
        if (!cancelled) setError(e.message)
      }
      if (!cancelled) handle = setTimeout(load, POLL_MS)
    }
    load()
    return () => { cancelled = true; clearTimeout(handle) }
  }, [locationId])

  const occurrence = data?.occurrence || null
  const roster = data?.roster || []

  return (
    <main className="max-w-6xl px-4 py-5 md:px-8">
      <PageHeader
        title="Who&apos;s coming"
        context={locationName}
        action={<Button as={Link} variant="secondary" className="max-md:h-11" href="/">Done</Button>}
      />

      {error && <NoteStrip className="mb-4">{error}</NoteStrip>}

      {!data ? (
        !error && <Loading label="Loading the class list…" />
      ) : !occurrence ? (
        <p className="text-sm text-un1t-subtle">
          No class on right now. The list opens 20 minutes before a class starts.
        </p>
      ) : roster.length === 0 ? (
        <p className="text-sm text-un1t-subtle">
          Nobody is booked into {occurrence.class_name || occurrence.name || 'this class'}.
        </p>
      ) : (
        <ClassRosterPanel roster={roster} occurrence={occurrence} showHr={false} />
      )}
    </main>
  )
}
