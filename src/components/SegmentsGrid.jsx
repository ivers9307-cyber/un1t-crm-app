'use client'

// SegmentsGrid — a list of every known tag with active count
// + per-channel deep-link broadcast hooks. Mig 085 / Phase 3.
//
// Each row has "Email these" and "WhatsApp these" links → /communications/new-email?segment=<tag> (email) or /communications/send?segment=<tag> (WhatsApp).
// The unified composer reads ?segment and pre-populates the AudienceBuilder with
// `{ field: 'tag', op: 'eq', value: <tag> }`, then the operator picks the channel
// (SMS / WhatsApp / email) there — no need to re-pick the audience.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Loading } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { LIST } from '@/components/requests/row-styles'
import SegmentRow, { SEGMENT_LINK } from '@/components/marketing/SegmentRow'

export default function SegmentsGrid() {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    fetch('/api/segments', { cache: 'no-store' })
      .then(r => r.json())
      .then(j => {
        if (!j.success) {
          setError(j.error || 'Failed to load segments')
        } else {
          setData(j.data)
        }
      })
      .catch(e => setError(e.message || 'Network error'))
  }, [])

  if (error) return <NoteStrip>The tag audiences could not be loaded. {error}</NoteStrip>
  if (!data) return <Loading inline label="Loading segments…" />
  if (data.length === 0) {
    return <p className="text-sm text-un1t-subtle">No segments defined yet. Tags appear here as they get assigned.</p>
  }

  return (
    <ul className={LIST}>
      {data.map((s) => (
        <SegmentRow
          key={s.tag}
          title={s.tag}
          sendTo={s.tag}
          query={`segment=${encodeURIComponent(s.tag)}`}
          description={s.description}
          aside={<span className="text-sm tabular-nums text-un1t-subtle">{s.count} {s.count === 1 ? 'person' : 'people'}</span>}
        >
          <Link href={`/contacts?tag=${encodeURIComponent(s.tag)}`} className={SEGMENT_LINK}>View contacts</Link>
        </SegmentRow>
      ))}
    </ul>
  )
}
