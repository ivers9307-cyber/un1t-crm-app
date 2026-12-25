'use client'

// ContactRaceHistory — the "Events" card on the /contacts/[id] profile
// page (mig 086). Lists every race event this contact has competed in
// (as captain or member), with team name, wave, finish time and — for
// host-run events (HOST-MASTER.6b) — the hosting party.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Loading, Tag } from '@/components/ui'
import { Notice, ROW } from '@/components/contact/profile-ui'

export default function ContactRaceHistory({ contactId }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/contacts/${contactId}/events`, { cache: 'no-store' })
      .then(r => r.json())
      .then(j => {
        if (cancelled) return
        if (!j.success) setError(j.error || 'Could not load race history')
        else setData(j.data)
      })
      .catch(e => { if (!cancelled) setError(e.message || 'Network error') })
    return () => { cancelled = true }
  }, [contactId])

  if (error) {
    return (
      <Notice>{error}</Notice>
    )
  }
  if (!data) {
    return (
      <Loading inline size="sm" label="Loading races…" />
    )
  }
  if (data.length === 0) {
    return (
      <p className="text-sm text-un1t-subtle">No race history yet.</p>
    )
  }

  return (
    <div>
      {data.map((r) => {
        const elapsed = formatElapsed(r.elapsed_seconds)
        const dateLabel = r.race?.race_date
          ? new Date(r.race.race_date).toLocaleDateString('en-IE', {
              day: 'numeric', month: 'short', year: 'numeric',
            })
          : ''
        const waveLabel = r.wave
          ? `${r.wave.label ? `${r.wave.label} · ` : ''}${(r.wave.start_time || '').slice(0, 5)}`
          : ''
        return (
          <div
            key={r.registration_id}
            className={`flex items-start justify-between gap-3 ${ROW}`}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <Link
                  href={`/events/${r.race?.id}/teams`}
                  className="min-w-0 break-words text-sm font-medium text-un1t-accent hover:underline"
                >
                  {r.race?.name || '(unknown race)'}
                </Link>
                <StatusPill status={r.registration_status} />
                {r.member_role === 'captain' && (
                  <Tag>Captain</Tag>
                )}
                {r.is_member && (
                  <Tag tone="mint">Member</Tag>
                )}
              </div>
              {/* HOST-MASTER.6b — hosting party (NULL host = internal UN1T event). */}
              {r.hostName && (
                <div className="mt-0.5 text-sm text-un1t-subtle">Hosted by {r.hostName}</div>
              )}
              <div className="mt-0.5 text-sm text-un1t-subtle">
                {dateLabel}
                {r.team?.name && <> · Team {r.team.name} ({r.team.size}-person)</>}
                {waveLabel && <> · {waveLabel}</>}
              </div>
            </div>
            <div className="text-right shrink-0">
              {elapsed ? (
                <div className="text-sm font-semibold tabular-nums text-un1t-text">{elapsed}</div>
              ) : r.race_started_at ? (
                <div className="text-sm text-tone-apricot-ink">On course</div>
              ) : (
                <div className="text-sm text-un1t-subtle">Not started</div>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function StatusPill({ status }) {
  const tones = { confirmed: 'mint', pending_payment: 'apricot', no_show: 'rose' }
  return <Tag tone={tones[status] || 'neutral'}>{status?.replaceAll('_', ' ')}</Tag>
}

function formatElapsed(seconds) {
  if (!Number.isFinite(seconds)) return ''
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}
