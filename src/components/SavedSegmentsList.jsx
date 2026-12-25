'use client'

// SEGPICK.1 — the operator's OWN saved audience filters (contact_segments,
// saved from the advanced filter on /contacts), listed on the Segments tab
// beside the hardcoded machine tags in SegmentsGrid.
//
// Two deliberately different things share the word "segment" here:
//   · tags (SegmentsGrid) → /communications/new-email?segment=<tag> (email) or /communications/send?segment=<tag> (WhatsApp)
//   · these saved filters      → /communications/new-email?segment_id=<uuid> (email) or /communications/send?segment_id=<uuid> (WhatsApp)
// The composer applies a saved filter wholesale; the tag link seeds one
// clause. Keeping the groups visually separate is the point — see the
// 2026-08-09 comms audit, where operators could not tell which was which.
//
// Membership is LIVE: the row stores a filter, not a frozen list of people,
// and it is re-evaluated every time it drives a send. Nothing in this product
// said so until now.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Loading } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { TEXT_LINK } from '@/components/field-classes'
import { LIST } from '@/components/requests/row-styles'
import SegmentRow from '@/components/marketing/SegmentRow'

export default function SavedSegmentsList({ locationId }) {
  const [segments, setSegments] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const res = await fetch(`/api/contacts/segments?location_id=${encodeURIComponent(locationId)}`, { cache: 'no-store' })
        const json = await res.json()
        if (!alive) return
        if (!json?.success) setError(json?.error || 'Failed to load saved segments')
        else setSegments(json.segments || [])
      } catch (e) {
        if (alive) setError(e?.message || 'Network error')
      }
    })()
    return () => { alive = false }
  }, [locationId])

  if (error) return <NoteStrip>The saved segments could not be loaded. {error}</NoteStrip>
  if (segments === null) return <Loading inline label="Loading saved segments…" />
  if (segments.length === 0) {
    return (
      <p className="text-sm text-un1t-subtle">
        No saved segments yet. Build a filter on{' '}
        <Link href="/contacts" className={TEXT_LINK}>Contacts</Link>{' '}
        and save it there. It appears here and in the composer for every send.
      </p>
    )
  }

  return (
    <>
      <p className="mb-3 max-w-3xl text-sm text-un1t-subtle">
        Your own saved filters from Contacts. Membership is live: each one stores a filter, not a
        frozen list of people, and it is re-run against the current contacts every time you send.
      </p>
      <ul className={LIST}>
        {segments.map(s => (
          <SegmentRow
            key={s.id}
            title={s.name}
            sendTo={s.name}
            query={`segment_id=${encodeURIComponent(s.id)}`}
            description={s.description || 'Saved filter with no description.'}
          />
        ))}
      </ul>
    </>
  )
}
