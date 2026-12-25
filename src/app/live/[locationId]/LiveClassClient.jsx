'use client'

// Coach live view client. Polls /api/live/[locationId] at an adaptive cadence
// (fast while a class/straps are live, idle back-off otherwise), renders the
// attendee grid + available-straps panel + override pairing flow + end-class
// button.

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Heart, RefreshCw, Square, Tv } from 'lucide-react'
import { Button, EmptyState, Loading, Modal, PageHeader, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { useAsk } from '@/components/use-ask'
import { INPUT, chipClasses } from '@/components/field-classes'
import { zoneForBpm } from '@/lib/heart-rate'
import { nextPollDelay, ACTIVE_POLL_MS } from '@/lib/live-poll'
import { DEFAULT_TZ } from '@shared/zoned-time'
import DetectedTab from './DetectedTab'
import ClassRosterPanel from './ClassRosterPanel'

// Poll cadence (active few-seconds vs idle back-off) lives in @/lib/live-poll.
const STALE_MS = 2 * 60 * 1000  // strap silent for 2min → "stale"

// GATES-2 — `canMutate` (from the page: a LIVE_MUTATION_ROLES role at this
// location) gates every control whose route would otherwise 403: End all,
// End, Pair, HR test mode and the Detected tab's Claim. Defaults closed.
//
// LIVE-TVBTN.1 — `tvToken` (from the page: this location's oldest active
// tv_displays token, or null) backs the "TV display" link. Null → no link.
//
// TZ.12 — `timeZone` (from the page: the location's IANA zone) is the studio
// clock for the overnight poll back-off and the Detected tab's times.
export default function LiveClassClient({ locationId, locationName, canMutate = false, tvToken = null, timeZone = DEFAULT_TZ }) {
  const [data, setData] = useState({ sessions: [], available_straps: [], roster: [], occurrence: null, has_bridge: undefined })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [endingAll, setEndingAll] = useState(false)
  const [pairing, setPairing] = useState(null) // strap object being paired
  const [tab, setTab] = useState('live')   // 'live' | 'detected'
  const [testModeUntil, setTestModeUntil] = useState(null)
  const [everLoaded, setEverLoaded] = useState(false)
  const [ask, askDialog] = useAsk()
  const lastTickRef = useRef(0)

  async function poll() {
    try {
      const res = await fetch(`/api/live/${locationId}`, { cache: 'no-store' })
      const json = await res.json()
      if (!res.ok || !json.ok) throw new Error(json.error || 'Live fetch failed')
      setData({
        sessions: json.sessions || [],
        available_straps: json.available_straps || [],
        roster: json.roster || [],
        occurrence: json.occurrence || null,
        // UN1TBOOK.13 — undefined (an older payload) leaves the panel's default.
        has_bridge: json.has_bridge,
      })
      setTestModeUntil(json.test_mode_until || null)
      setError(null)
      setEverLoaded(true)
      return json
    } catch (e) {
      setError(e.message)
      return null
    } finally {
      setLoading(false)
      lastTickRef.current = Date.now()
    }
  }

  // Self-scheduling adaptive loop: fast while a class/straps are live, idle
  // back-off otherwise. On error, retry at the active cadence.
  useEffect(() => {
    let cancelled = false
    let handle
    async function loop() {
      const json = await poll()
      if (cancelled) return
      handle = setTimeout(loop, json ? nextPollDelay(json, new Date(), timeZone) : ACTIVE_POLL_MS)
    }
    loop()
    return () => { cancelled = true; clearTimeout(handle) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationId, timeZone])

  async function endAll() {
    if (!(await ask({ title: `End all ${data.sessions.length} active sessions?`, confirmLabel: 'End all sessions', cancelLabel: 'Keep going', danger: true }))) return
    setEndingAll(true)
    try {
      const res = await fetch(`/api/live/${locationId}/end-all`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok || !json.ok) throw new Error(json.error || 'End-all failed')
    } catch (e) {
      setError(e.message)
    } finally {
      setEndingAll(false)
      poll()
    }
  }

  async function endOne(sessionId) {
    try {
      const res = await fetch(`/api/live/sessions/${sessionId}/end`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok || !json.ok) throw new Error(json.error || 'End failed')
    } catch (e) {
      setError(e.message)
    }
    poll()
  }

  async function pair({ strap, contactId }) {
    try {
      const res = await fetch(`/api/live/${locationId}/pair`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          device_key: strap.device_key,
          contact_id: contactId,
          bridge_id: strap.bridgeId,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.ok) throw new Error(json.error || 'Pair failed')
      setPairing(null)
      poll()
    } catch (e) {
      setError(e.message)
    }
  }

  return (
    <main className="max-w-6xl px-4 py-5 md:px-8">
      <PageHeader
        title="Live class"
        context={<>{locationName} · <RefreshIndicator lastTickRef={lastTickRef} everLoaded={everLoaded} /></>}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {/* Open the in-class TV display (the token-keyed board this location
                casts to the studio screen) in a new tab. W0.9c removed the
                location-keyed /tv/<locationId>; LIVE-TVBTN.1 restored the link
                via the page-loaded tv_displays token. Deliberately NO ?kiosk=1
                and NO ?device= — a staff preview must not stamp a kiosk render
                heartbeat (src/app/api/public/tv-live/[token]/route.js). */}
            {tvToken && (
              <Button as={Link} variant="secondary" icon={Tv} className="max-md:h-11" href={`/tv/live/${encodeURIComponent(tvToken)}`} target="_blank" rel="noreferrer">
                TV display
              </Button>
            )}
            {canMutate && data.sessions.length > 0 && (
              <Button variant="danger" icon={Square} className="max-md:h-11" onClick={endAll} loading={endingAll}>
                {endingAll ? 'Ending…' : 'End all sessions'}
              </Button>
            )}
            <Button as={Link} variant="ghost" className="max-md:h-11" href="/">Done</Button>
          </div>
        }
      />

      {error && <NoteStrip className="mb-4">{error}</NoteStrip>}

      <div className="mb-5 flex flex-wrap gap-2">
        {[['live', 'Live board'], ['detected', 'Detected']].map(([key, label]) => (
          <button key={key} type="button" onClick={() => setTab(key)} aria-pressed={tab === key} className={chipClasses(tab === key)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'detected' ? (
        <DetectedTab locationId={locationId} canClaim={canMutate} timeZone={timeZone} />
      ) : loading && data.sessions.length === 0 ? (
        <Loading label="Loading live class…" />
      ) : !everLoaded ? (
        // Nothing has been read yet, so an empty board would be a guess.
        <p className="text-sm text-un1t-subtle">The board could not be loaded. It keeps trying by itself.</p>
      ) : (
        <>
          <TestModeControl locationId={locationId} testModeUntil={testModeUntil} onChange={setTestModeUntil} canMutate={canMutate} />

          <SessionGrid
            sessions={data.sessions}
            onEndOne={canMutate ? endOne : null}
          />

          <ClassRosterPanel roster={data.roster} occurrence={data.occurrence} hasBridge={data.has_bridge} />

          <AvailableStrapsPanel
            straps={data.available_straps}
            onStartPair={canMutate ? (strap) => setPairing(strap) : null}
          />

          {canMutate && pairing && (
            <PairModal
              strap={pairing}
              locationId={locationId}
              onCancel={() => setPairing(null)}
              onConfirm={(contactId) => pair({ strap: pairing, contactId })}
            />
          )}
        </>
      )}
      {askDialog}
    </main>
  )
}

// ── components ───────────────────────────────────────────────────

function TestModeControl({ locationId, testModeUntil, onChange, canMutate = false }) {
  const [busy, setBusy] = useState(false)
  const activeMs = testModeUntil ? new Date(testModeUntil).getTime() : 0
  const active = activeMs > Date.now()
  const minsLeft = active ? Math.max(1, Math.round((activeMs - Date.now()) / 60000)) : 0

  async function enable() {
    setBusy(true)
    try {
      const res = await fetch(`/api/live/${locationId}/test-mode`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ minutes: 120 }),
      })
      const json = await res.json()
      if (json.ok) onChange?.(json.test_mode_until)
    } finally { setBusy(false) }
  }
  async function disable() {
    setBusy(true)
    try {
      const res = await fetch(`/api/live/${locationId}/test-mode`, { method: 'DELETE' })
      const json = await res.json()
      if (json.ok) onChange?.(null)
    } finally { setBusy(false) }
  }

  if (active) {
    return (
      <NoteStrip tone="apricot" className="mb-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p><span className="font-semibold">HR test mode on</span>: registered straps route for about {minsLeft} min</p>
          {canMutate && <Button variant="secondary" size="sm" className="max-md:h-11 sm:ml-auto" onClick={disable} loading={busy}>Turn off</Button>}
        </div>
      </NoteStrip>
    )
  }
  if (!canMutate) return null
  return (
    <Button variant="secondary" size="sm" className="mb-5 max-md:h-11" onClick={enable} loading={busy}>
      Enable HR test mode (2h)
    </Button>
  )
}

function SessionGrid({ sessions, onEndOne }) {
  if (sessions.length === 0) {
    return (
      <EmptyState
        icon={<Heart size={28} aria-hidden="true" />}
        title="No active sessions"
        description="Sessions start by themselves when a registered strap starts broadcasting during a booked class. Walk-ins can be paired below."
      />
    )
  }
  return (
    <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {sessions.map((s) => (
        <SessionTile key={s.id} session={s} onEnd={onEndOne ? () => onEndOne(s.id) : null} />
      ))}
    </section>
  )
}

// The zone colours are the heart-rate ones the TV and the member app use.
function SessionTile({ session, onEnd }) {
  const zone = session.currentBpm != null
    ? zoneForBpm(session.currentBpm, session.maxHrUsed)
    : null
  const stale = isStale(session.lastSampleAt)

  return (
    <div
      className="relative overflow-hidden rounded-xl border border-un1t-border bg-un1t-bg p-4 green:rounded-[16px]"
      style={zone ? { borderColor: zone.color } : undefined}
    >
      {zone && <div className="absolute inset-0 opacity-10" style={{ backgroundColor: zone.color }} aria-hidden="true" />}
      <div className="relative">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-base font-semibold text-un1t-text">{session.contactFirstName}</p>
            <p className="truncate text-sm text-un1t-subtle">{session.contactName}</p>
          </div>
          {onEnd && (
            <Button variant="secondary" size="sm" className="h-11 shrink-0" onClick={onEnd} title="End this session" aria-label={`End the session for ${session.contactName || session.contactFirstName || 'this member'}`}>End</Button>
          )}
        </div>

        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-3xl font-bold tabular-nums text-un1t-text">
            {session.currentBpm ?? '—'}
            <span className="ml-1 text-sm font-medium text-un1t-subtle">bpm</span>
          </p>
          {zone && (
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-un1t-text">
              <span className="h-3 w-3 rounded-full" style={{ backgroundColor: zone.color }} aria-hidden="true" />
              {zone.label}
            </span>
          )}
        </div>

        <p className="mt-2 text-sm text-un1t-subtle">
          {stale ? (
            <span className="font-medium text-tone-rose-ink">Strap silent · {formatSinceShort(session.lastSampleAt)}</span>
          ) : (
            <>
              Started {formatSinceShort(session.startedAt)}
              {session.deviceIdentifier && ` · ${session.deviceIdentifier.slice(-5)}`}
            </>
          )}
        </p>
      </div>
    </div>
  )
}

function AvailableStrapsPanel({ straps, onStartPair }) {
  if (straps.length === 0) {
    return null
  }
  return (
    <section className="mt-8">
      <h2 className="text-lg font-semibold text-un1t-text green:font-bold">Available straps</h2>
      <p className="mb-3 mt-1 max-w-prose text-sm text-un1t-subtle">
        Broadcasting, not yet routed. Members with a registered strap go to their
        session by themselves when they walk in. Use this list to pair a walk-in
        or lent strap to someone.
      </p>
      <ul className="divide-y divide-un1t-border border-y border-un1t-border">
        {straps.map((s) => (
          <li key={s.device_key} className="flex items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2">
                <span className="break-words text-sm font-medium text-un1t-text">{s.name || 'Heart-rate strap'}</span>
                <Tag>{s.protocol === 'ant' ? 'ANT+' : 'BLE'}</Tag>
              </p>
              <p className="break-all text-sm text-un1t-subtle">{s.device_key}</p>
            </div>
            {s.lastBpm != null && (
              <p className="shrink-0 text-base font-semibold tabular-nums text-un1t-text">{s.lastBpm}<span className="ml-1 text-sm font-normal text-un1t-subtle">bpm</span></p>
            )}
            {onStartPair && (
              <Button variant="secondary" className="h-11 shrink-0" onClick={() => onStartPair(s)}>Pair</Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function PairModal({ strap, locationId, onCancel, onConfirm }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/live/${locationId}/contacts?q=${encodeURIComponent(query.trim())}`)
        const json = await res.json()
        if (!cancelled) { setResults(json.ok ? (json.contacts || []) : []); setFailed(!json.ok) }
      } catch { if (!cancelled) { setResults([]); setFailed(true) } }
    }, 250)
    return () => { cancelled = true; clearTimeout(t) }
  }, [query, locationId])

  return (
    <Modal open onClose={onCancel} title="Pair strap" footer={<Button variant="secondary" className="max-md:h-11" onClick={onCancel}>Cancel</Button>}>
      <p className="break-all text-sm text-un1t-subtle">{strap.device_key}</p>
      <p className="mt-2 text-sm text-un1t-text">
        Pick a member to assign this strap to for the rest of class.
        You can also register the strap permanently on their profile
        afterwards so it goes to them by itself next time.
      </p>

      <input
        type="search"
        autoFocus
        placeholder="Search members…"
        aria-label="Search members"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className={`${INPUT} mt-3 w-full`}
      />

      <ul className="mt-2 max-h-72 divide-y divide-un1t-border overflow-auto border-y border-un1t-border">
        {results.length === 0 ? (
          <li className="py-3 text-sm text-un1t-subtle">{failed ? 'Could not search. Type again to retry.' : 'No matches'}</li>
        ) : (
          results.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true)
                  await onConfirm(c.id)
                  setBusy(false)
                }}
                className="block min-h-[44px] w-full px-3 py-2 text-left text-sm text-un1t-text hover:bg-un1t-surface disabled:opacity-50"
              >
                {c.name}
              </button>
            </li>
          ))
        )}
      </ul>
    </Modal>
  )
}

function RefreshIndicator({ lastTickRef, everLoaded }) {
  const [, force] = useState(0)
  // Re-render once a second so the "Xs ago" stays fresh.
  useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [])
  // eslint-disable-next-line react-hooks/refs -- reading lastTickRef.current during render is intentional: the parent component mutates this ref each time it refreshes; we re-render via the force-tick above and read the ref here to compute the freshness label. Moving the timestamp into state would force a re-render on every parent tick, which is the opposite of what we want.
  const sinceMs = Date.now() - lastTickRef.current
  return (
    <span className="inline-flex items-center gap-1 tabular-nums">
      <RefreshCw size={14} aria-hidden="true" className={everLoaded && sinceMs < 4000 ? '' : 'animate-spin'} />
      {/* Nothing read yet: a count from zero would differ between server and browser. */}
      {everLoaded ? `Updated ${Math.floor(sinceMs / 1000)}s ago` : 'Updating…'}
    </span>
  )
}

// ── helpers ──────────────────────────────────────────────────────

function isStale(lastSampleAt) {
  if (!lastSampleAt) return false
  return Date.now() - new Date(lastSampleAt).getTime() > STALE_MS
}

function formatSinceShort(iso) {
  if (!iso) return ''
  const ms = Date.now() - new Date(iso).getTime()
  if (ms < 60_000) return `${Math.floor(ms / 1000)}s ago`
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ago`
  return `${Math.floor(ms / 3_600_000)}h ago`
}
