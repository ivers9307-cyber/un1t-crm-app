// src/app/live/[locationId]/DetectedTab.jsx
'use client'

// HR-DETECT.1 — durable "Detected" tab: every strap the bridge has recorded at
// this location (linked or not), with appearance history + linking. Polls
// /api/live/[id]/detections slower than the 2s live board.
//
// HR-CLAIM.1 — the "Claim" flow: tapping a candidate registers the strap to
// that member in one go (contact_devices via register-device, which also
// adopts today's open contact-less session). Candidates are ranked by the
// server: the live class roster first, then the name search. One-off "pair
// for today" lives on the Live tab's straps panel.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Button, EmptyState, Loading, Modal, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { INPUT, chipClasses } from '@/components/field-classes'
import { DEFAULT_TZ } from '@shared/zoned-time'
import { visitTimeLabel } from '@/lib/tv-board-time'

const POLL_MS = 12000

// GATES-2 — `canClaim` (the page's canMutate): Claim calls register-device,
// which needs a coach role at the location. Defaults closed.
//
// TZ.12 — `timeZone` (the location's IANA zone, from the page) is the clock the
// visit times are shown on: the studio's, not Dublin's.
export default function DetectedTab({ locationId, canClaim = false, timeZone = DEFAULT_TZ }) {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [filter, setFilter] = useState('all')   // all | unlinked | live
  const [query, setQuery] = useState('')
  const [linking, setLinking] = useState(null)   // detection row being linked

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/live/${locationId}/detections`, { cache: 'no-store' })
      const json = await res.json()
      if (!res.ok || !json.ok) throw new Error(json.error || 'Failed to load detections')
      setRows(json.detections || [])
      setError(null)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [locationId])

  useEffect(() => {
    load()
    const t = setInterval(load, POLL_MS)
    return () => clearInterval(t)
  }, [load])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter((r) => {
      if (filter === 'unlinked' && r.linked_contact) return false
      if (filter === 'live' && !r.live_now) return false
      if (q) {
        const hay = `${r.last_name || ''} ${r.device_key} ${r.linked_contact?.name || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [rows, filter, query])

  return (
    <section>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold text-un1t-text green:font-bold">Detected heart-rate devices</h2>
        <span className="text-sm tabular-nums text-un1t-subtle">{filtered.length} shown</span>
      </div>

      <div className="mb-4 mt-3 flex flex-wrap items-center gap-2">
        {[['all', 'All'], ['unlinked', 'Unlinked'], ['live', 'Live now']].map(([key, label]) => (
          <button key={key} type="button" onClick={() => setFilter(key)} aria-pressed={filter === key} className={chipClasses(filter === key)}>
            {label}
          </button>
        ))}
        <input
          type="search"
          placeholder="Search name or key…"
          aria-label="Search name or key"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className={`${INPUT} w-full sm:ml-auto sm:w-56`}
        />
      </div>

      {error && <NoteStrip className="mb-4">{error}</NoteStrip>}

      {loading && rows.length === 0 ? (
        <Loading label="Loading detections…" />
      ) : filtered.length === 0 ? (
        // With an error above and nothing read, "none yet" would be a guess.
        !(error && rows.length === 0) && (
          <EmptyState
            title={`No detections${filter !== 'all' || query.trim() ? ' match this filter' : ' yet'}`}
            description="Straps appear here once the bridge sees them broadcasting during a class."
          />
        )
      ) : (
        <ul className="divide-y divide-un1t-border border-y border-un1t-border">
          {filtered.map((r) => (
            <DetectionRow key={r.id} row={r} locationId={locationId} timeZone={timeZone} onLink={canClaim ? () => setLinking(r) : null} />
          ))}
        </ul>
      )}

      {canClaim && linking && (
        <ClaimModal
          row={linking}
          locationId={locationId}
          onClose={() => setLinking(null)}
          onDone={() => { setLinking(null); load() }}
        />
      )}
    </section>
  )
}

function DetectionRow({ row, locationId, timeZone, onLink }) {
  const [open, setOpen] = useState(false)
  const [visits, setVisits] = useState(null)

  async function toggle() {
    const next = !open
    setOpen(next)
    if (next && visits == null) {
      try {
        const res = await fetch(`/api/live/${locationId}/detection-visits?detection_id=${row.id}`, { cache: 'no-store' })
        const json = await res.json()
        setVisits(json.ok ? (json.visits || []) : 'failed')
      } catch { setVisits('failed') }
    }
  }

  return (
    <li className="py-3 text-sm">
      <div className="flex items-start gap-2">
        <Button variant="ghost" size="icon" icon={open ? ChevronDown : ChevronRight} className="-ml-2 h-11 w-11 shrink-0" onClick={toggle} title="Show visit history" aria-label={`Visit history for ${row.last_name || row.device_key}`} aria-expanded={open} />
        <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-4">
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2">
              <span className="break-words text-base font-semibold text-un1t-text">{row.last_name || 'Heart-rate strap'}</span>
              <Tag>{row.protocol === 'ant' ? 'ANT+' : 'BLE'}</Tag>
              {row.live_now && <Tag tone="mint">Live now</Tag>}
            </p>
            <p className="break-all text-un1t-subtle">{row.device_key}</p>
          </div>
          <div className="text-un1t-subtle sm:text-right">
            {row.linked_contact && <p className="font-medium text-un1t-text">Linked to {row.linked_contact.name}</p>}
            <p className="tabular-nums">
              {row.visit_count} visit{row.visit_count === 1 ? '' : 's'} · {row.last_bpm != null ? `${row.last_bpm} bpm · ` : ''}{formatSince(row.last_seen_at)}
            </p>
          </div>
        </div>
        {!row.linked_contact && onLink && (
          <Button variant="secondary" className="h-11 shrink-0" onClick={onLink}>Claim</Button>
        )}
      </div>

      {open && (
        <div className="mt-1 pl-11 text-un1t-subtle">
          {visits == null ? (
            <p>Loading…</p>
          ) : visits === 'failed' ? (
            <p>Could not load the visits. Reload the page to try again.</p>
          ) : visits.length === 0 ? (
            <p>No recorded visits.</p>
          ) : (
            <ul className="space-y-1">
              {visits.map((v) => (
                <li key={v.id}>
                  {visitTimeLabel(v.started_at, timeZone)}{v.class_name ? ` · ${v.class_name}` : ''}
                  {v.peak_bpm != null ? ` · peak ${v.peak_bpm} bpm` : ''}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  )
}

// HR-CLAIM.1 — one-tap claim. Candidates arrive ranked from the server (live
// class roster first, tagged on_roster), and tapping one registers the strap
// permanently — register-device also adopts today's open contact-less session
// so the member gets the class being recorded right now.
function ClaimModal({ row, locationId, onClose, onDone }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [className, setClassName] = useState(null)
  const [failed, setFailed] = useState(false)
  const [deviceType, setDeviceType] = useState('chest_strap')
  const [busyId, setBusyId] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let cancelled = false
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/live/${locationId}/contacts?q=${encodeURIComponent(query.trim())}`)
        const json = await res.json()
        if (!cancelled) {
          setResults(json.ok ? (json.contacts || []) : [])
          setClassName(json.ok ? (json.class_name || null) : null)
          setFailed(!json.ok)
        }
      } catch { if (!cancelled) { setResults([]); setFailed(true) } }
    }, 250)
    return () => { cancelled = true; clearTimeout(t) }
  }, [query, locationId])

  async function claim(contactId) {
    if (busyId) return
    setBusyId(contactId); setError(null)
    try {
      const res = await fetch(`/api/live/${locationId}/register-device`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          device_key: row.device_key,
          contact_id: contactId,
          device_type: deviceType,
          // The advertised name ("WHOOP 5C00039155") embeds the device serial —
          // the identity anchor that survives an address change, and the label
          // a human recognises on the member's profile. register-device already
          // accepts it; dropping it here was discarding it.
          label: row.last_name || undefined,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.ok) throw new Error(json.error || 'Claim failed')
      onDone()
    } catch (e) { setError(e.message); setBusyId(null) }
  }

  const rosterResults = results.filter((c) => c.on_roster)
  const otherResults = results.filter((c) => !c.on_roster)

  function candidateButton(c) {
    return (
      <li key={c.id}>
        <button
          type="button"
          disabled={!!busyId}
          onClick={() => claim(c.id)}
          className={`block min-h-[44px] w-full px-3 py-2 text-left text-sm text-un1t-text hover:bg-un1t-surface disabled:opacity-50 ${busyId === c.id ? 'bg-un1t-surface font-medium' : ''}`}
        >
          {busyId === c.id ? `Claiming for ${c.name}…` : c.name}
        </button>
      </li>
    )
  }

  return (
    <Modal open onClose={onClose} title="Claim strap for member" footer={<Button variant="secondary" className="max-md:h-11" onClick={onClose}>Cancel</Button>}>
      <p className="break-all text-sm text-un1t-subtle">{row.device_key}</p>
      <p className="mt-2 text-sm text-un1t-text">
        Tapping a member registers this strap to their profile: today&apos;s class is credited to them and every future class goes to them by itself. For a one-off lent strap, use &quot;Pair&quot; on the Live board instead.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-un1t-subtle">Device type:</span>
        {[['chest_strap', 'Chest strap'], ['watch', 'Watch']].map(([key, label]) => (
          <button key={key} type="button" onClick={() => setDeviceType(key)} aria-pressed={deviceType === key} className={chipClasses(deviceType === key)}>
            {label}
          </button>
        ))}
      </div>

      <input
        type="search"
        autoFocus
        placeholder="Search members…"
        aria-label="Search members"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className={`${INPUT} mt-3 w-full`}
      />
      {error && <NoteStrip className="mt-3">{error}</NoteStrip>}
      <ul className="mt-2 max-h-72 divide-y divide-un1t-border overflow-auto border-y border-un1t-border">
        {results.length === 0 ? (
          <li className="py-3 text-sm text-un1t-subtle">{failed ? 'Could not search. Type again to retry.' : 'No matches'}</li>
        ) : (
          <>
            {rosterResults.length > 0 && (
              <li className="bg-un1t-surface px-3 py-1.5 text-sm font-semibold text-un1t-subtle">
                In this class{className ? ` · ${className}` : ''}
              </li>
            )}
            {rosterResults.map(candidateButton)}
            {rosterResults.length > 0 && otherResults.length > 0 && (
              <li className="bg-un1t-surface px-3 py-1.5 text-sm font-semibold text-un1t-subtle">
                All members
              </li>
            )}
            {otherResults.map(candidateButton)}
          </>
        )}
      </ul>
    </Modal>
  )
}

function formatSince(iso) {
  if (!iso) return ''
  const ms = Date.now() - new Date(iso).getTime()
  if (ms < 60_000) return 'just now'
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ago`
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h ago`
  return `${Math.floor(ms / 86_400_000)}d ago`
}

