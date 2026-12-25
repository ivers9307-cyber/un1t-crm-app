'use client'

// RaceControlPanel — race-day operator UI for standalone race events
// (mig 082). Sources race_registrations (not bookings) so race
// timing is fully decoupled from the booking flow.
//
// Three sections, designed for tablet-finger-friendly interaction:
//   1. Next Up   — registrations not started yet, sorted by
//                  registered_at ascending. Big "Start" button per
//                  row. Tap → POSTs /api/registrations/[id]/race-start.
//   2. On Course — started but not finished. Sorted longest-on-course
//                  first (oldest race_started_at at top — most likely
//                  next finisher, makes the operator's tap target
//                  most accurate). Live elapsed timer ticks at 500ms.
//   3. Completed — finished registrations. Sorted fastest first.
//                  Reset button per row in case the operator tapped
//                  the wrong team.
//
// Polls /api/events/[id]/control-board every 2 seconds so multiple
// operators stay in sync.
//
// Each row shows: team name + size badge + member names with captain
// highlighted. Cancelled / no_show registrations are filtered from
// the active sections.

import { useEffect, useMemo, useRef, useState } from 'react'
import { Play, Square, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { Button, Loading, Tag } from '@/components/ui'
import { formatElapsed, classifyBookingState, penaltySumSeconds, elapsedWithPenalties, canStartRace } from '@/lib/race-control'
import RaceAdjustModal from './RaceAdjustModal'
import NoteStrip from './NoteStrip'
import { chipClasses } from './field-classes'

const COMPOSITION_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'all_members', label: 'Members only' },
  { id: 'mixed', label: 'Mixed' },
  { id: 'all_non_members', label: 'Non-members' },
]

// W1.S2 — `brand` (the event location's resolved brand, from the server page)
// labels verified members; empty renders the bare word.
export default function RaceControlPanel({ raceId, brand = '' }) {
  const [board, setBoard] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [actionBusy, setActionBusy] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [compositionFilter, setCompositionFilter] = useState('all')
  const [, setTick] = useState(0)
  const pollRef = useRef(null)
  // Mig 124 (RD3): which registration is open in the Adjust modal.
  // null = closed. Holds the registration id; the modal reads the
  // live row from board.registrations on every render so penalty
  // adds/deletes inside the modal reflect immediately when the
  // 2s polling tick lands.
  const [adjustingId, setAdjustingId] = useState(null)

  async function fetchBoard() {
    try {
      const r = await fetch(`/api/events/${raceId}/control-board`, { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setLoadError(j.error || `Fetch failed (${r.status})`)
        return
      }
      setBoard(j)
      setLoadError(null)
    } catch (e) {
      setLoadError(e.message || 'Network error')
    }
  }

  useEffect(() => {
    fetchBoard()
    pollRef.current = setInterval(fetchBoard, 2000)
    const tickInt = setInterval(() => setTick((t) => t + 1), 500)
    return () => {
      clearInterval(pollRef.current)
      clearInterval(tickInt)
    }
    // eslint-disable-next-line
  }, [raceId])

  async function fireAction(registrationId, action) {
    setActionBusy(registrationId)
    setActionError(null)
    try {
      const r = await fetch(`/api/registrations/${registrationId}/${action}`, { method: 'POST' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        throw new Error(j.error || `${action} failed (${r.status})`)
      }
      await fetchBoard()
    } catch (e) {
      setActionError(`${action}: ${e.message || 'failed'}`)
    } finally {
      setActionBusy(null)
    }
  }

  // Wave lookup so each registration row can render its wave badge
  // without N round-trips. Built once per board update.
  const wavesById = useMemo(() => {
    const m = new Map()
    for (const w of (board?.race?.waves || [])) m.set(w.id, w)
    return m
  }, [board])

  const sections = useMemo(() => {
    if (!board) return { next_up: [], on_course: [], completed: [] }
    const buckets = { next_up: [], on_course: [], completed: [], no_show: [] }
    const matchesFilter = (r) => {
      if (compositionFilter === 'all') return true
      return r.team_composition === compositionFilter
    }
    for (const r of (board.registrations || [])) {
      if (!matchesFilter(r)) continue
      // classifyBookingState reads { status, race_started_at,
      // race_finished_at } — same shape as race_registrations.
      const state = classifyBookingState(r)
      buckets[state].push(r)
    }
    // Next Up: sort by wave start_time first (so the next wave's
    // teams cluster together at the top), then by registered_at
    // within each wave. Falls back to registered_at when wave_id
    // is missing.
    buckets.next_up.sort((a, b) => {
      const wa = wavesById.get(a.wave_id)?.start_time || ''
      const wb = wavesById.get(b.wave_id)?.start_time || ''
      const cmp = wa.localeCompare(wb)
      if (cmp !== 0) return cmp
      return (a.registered_at || '').localeCompare(b.registered_at || '')
    })
    buckets.on_course.sort((a, b) => (a.race_started_at || '').localeCompare(b.race_started_at || ''))
    buckets.completed.sort((a, b) => {
      // Mig 124: rank by adjusted time (base + penalties) so a team
      // with a +30s penalty doesn't keep their pre-adjustment podium
      // position. Falls back to Infinity for half-stamped rows so
      // they sort to the bottom rather than throwing.
      const ea = elapsedWithPenalties(a.race_started_at, a.race_finished_at, a.penalties) ?? Infinity
      const eb = elapsedWithPenalties(b.race_started_at, b.race_finished_at, b.penalties) ?? Infinity
      return ea - eb
    })
    return buckets
  }, [board, wavesById, compositionFilter])

  if (loadError && !board) {
    return (
      <NoteStrip>
        <p className="font-semibold">Could not load the race board</p>
        <p>{loadError}. It tries again every 2 seconds.</p>
      </NoteStrip>
    )
  }
  if (!board) return <Loading label="Loading race board…" />

  const adjusting = (board.registrations || []).find((r) => r.id === adjustingId) || null

  return (
    <div className="space-y-8">
      {actionError && <NoteStrip>{actionError}</NoteStrip>}

      <div role="group" aria-label="Show teams" className="flex flex-wrap items-center gap-2">
        {COMPOSITION_FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={compositionFilter === f.id}
            onClick={() => setCompositionFilter(f.id)}
            className={chipClasses(compositionFilter === f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      <Section title="On course" count={sections.on_course.length} emptyText="No teams currently on the course.">
        {sections.on_course.map((r) => (
          <OnCourseRow key={r.id} registration={r} wave={wavesById.get(r.wave_id)} busy={actionBusy === r.id} onFinish={() => fireAction(r.id, 'race-finish')} onAdjust={() => setAdjustingId(r.id)} brand={brand} />
        ))}
      </Section>

      <Section title="Next up" count={sections.next_up.length} emptyText="No teams registered yet.">
        {sections.next_up.map((r) => (
          <NextUpRow key={r.id} registration={r} wave={wavesById.get(r.wave_id)} busy={actionBusy === r.id} onStart={() => fireAction(r.id, 'race-start')} onAdjust={() => setAdjustingId(r.id)} brand={brand} />
        ))}
      </Section>

      <Section title="Completed" count={sections.completed.length} emptyText="No teams have finished yet.">
        {sections.completed.map((r, i) => (
          <CompletedRow key={r.id} registration={r} wave={wavesById.get(r.wave_id)} rank={i + 1} busy={actionBusy === r.id} onReset={() => fireAction(r.id, 'race-reset')} onAdjust={() => setAdjustingId(r.id)} brand={brand} />
        ))}
      </Section>

      {/* Adjust modal — opens against the live registration row from
          board.registrations so penalty edits inside the modal reflect
          immediately when the 2s polling tick lands. Closes on outside
          click + the X button. */}
      <RaceAdjustModal
        open={adjustingId != null}
        registration={adjusting}
        teamName={adjusting?.teams?.name || ''}
        onClose={() => setAdjustingId(null)}
        onChanged={fetchBoard}
      />
    </div>
  )
}

function Section({ title, count, emptyText, children }) {
  return (
    <section>
      <h2 className="mb-2 flex items-center gap-2 text-lg font-semibold text-un1t-text green:font-bold">
        {title} <Tag>{count}</Tag>
      </h2>
      {count === 0
        ? <p className="border-y border-un1t-border py-4 text-sm text-un1t-subtle">{emptyText}</p>
        : <ul className="divide-y divide-un1t-border border-y border-un1t-border">{children}</ul>}
    </section>
  )
}

// One team: who they are on the left; the clock and the buttons on the right,
// or underneath on a phone.
function TeamRow({ registration, wave, brand = '', rank = null, clock = null, children }) {
  const memberNoun = brand ? `${brand} member` : 'member'
  const team = registration.teams
  const members = team?.team_members || []
  const waveTime = wave?.start_time ? wave.start_time.slice(0, 5) : null
  const waveText = wave ? (wave.label ? `${wave.label} · ${waveTime}` : waveTime) : null
  return (
    <li className="flex flex-col gap-3 py-3 md:flex-row md:items-center md:gap-4">
      <div className="flex min-w-0 flex-1 gap-3">
        {rank != null && <span className="shrink-0 pt-0.5 text-lg font-bold tabular-nums text-un1t-subtle">#{rank}</span>}
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 break-words text-lg font-semibold text-un1t-text">{team?.name || '(no team)'}</span>
            {registration.team_composition === 'all_members' && <Tag tone="mint" title={`All team members are verified ${memberNoun}s`}>Members</Tag>}
            {registration.team_composition === 'mixed' && <Tag title="Mixed team: members and non-members">Mixed</Tag>}
          </p>
          <p className="text-sm text-un1t-subtle">{[waveText, team?.size && `${team.size}-person`].filter(Boolean).join(' · ')}</p>
          {members.length > 0 && (
            <p className="break-words text-sm text-un1t-subtle">
              {members.map((m, i) => (
                <span key={m.id || i}>
                  {i > 0 && ', '}
                  <span className={m.role === 'captain' ? 'font-medium text-un1t-text' : ''}>{m.name}</span>
                  {m.role === 'captain' && ' (captain)'}
                  {m.is_member && <span title={`Verified ${memberNoun}`}> (member)</span>}
                </span>
              ))}
            </p>
          )}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 md:justify-end">
        {clock}
        {children}
      </div>
    </li>
  )
}

// The clock, with the penalties already in it. When there are any, their sum
// is written beside it; the title lists each one.
function RaceClock({ seconds, penalties }) {
  const total = penaltySumSeconds(penalties)
  const breakdown = (penalties || []).map((p) => `${p.seconds > 0 ? '+' : ''}${p.seconds}s: ${p.reason}`).join('\n')
  return (
    <span className="flex items-baseline gap-2 max-md:w-full md:pr-2">
      <span className="text-2xl font-bold tabular-nums text-un1t-text">{formatElapsed(seconds)}</span>
      {total !== 0 && (
        <span className={`text-sm font-semibold tabular-nums ${total > 0 ? 'text-tone-apricot-ink' : 'text-tone-mint-ink'}`} title={breakdown}>
          {total > 0 ? `+${total}s penalty` : `${total}s credit`}
        </span>
      )}
    </span>
  )
}

function AdjustButton({ registration, onAdjust }) {
  return (
    <Button
      variant="secondary"
      icon={SlidersHorizontal}
      className="min-h-[48px]"
      onClick={onAdjust}
      title="Adjust times and manage penalties"
      aria-label={`Adjust ${registration.teams?.name || 'team'}`}
    >
      Adjust
    </Button>
  )
}

// The one big press of a row: at least 56px tall, whatever the screen.
const BIG = '!h-auto min-h-[56px] min-w-[136px] !text-base max-md:flex-1'

// RACEDAY.3 — a Start button the server can only refuse is worse than no
// button. race-start 409s anything but `confirmed`, and classifyBookingState
// only diverts no_show/cancelled, so a pending_payment registration sits in
// Next Up looking startable. Live in the 5 Sep field (registration 8f714b71,
// 11:12 wave), and the operator would only discover it with
// a competitor already on the line. Show WHY instead — the row stays, because
// the team is really there and somebody has to sort the payment out.
function NextUpRow({ registration, wave, busy, onStart, onAdjust, brand }) {
  return (
    <TeamRow registration={registration} wave={wave} brand={brand}>
      <AdjustButton registration={registration} onAdjust={onAdjust} />
      {canStartRace(registration) ? (
        <Button size="lg" icon={Play} loading={busy} className={BIG} onClick={onStart}>{busy ? 'Starting…' : 'Start'}</Button>
      ) : (
        <Tag tone="rose" className="!inline-block first-letter:uppercase" title="This registration can't be started until its status is confirmed.">
          {String(registration?.status || 'not confirmed').replace(/_/g, ' ')}
        </Tag>
      )}
    </TeamRow>
  )
}

function OnCourseRow({ registration, wave, busy, onFinish, onAdjust, brand }) {
  const nowMs = Date.now()
  const startedMs = registration.race_started_at ? Date.parse(registration.race_started_at) : nowMs
  // Live elapsed = wallclock - start, with any penalty already given added in
  // (an operator may give one mid-race: "false start, +10s").
  const baseElapsed = Math.max(0, Math.floor((nowMs - startedMs) / 1000))
  const totalElapsed = Math.max(0, baseElapsed + penaltySumSeconds(registration.penalties))

  return (
    <TeamRow registration={registration} wave={wave} brand={brand} clock={<RaceClock seconds={totalElapsed} penalties={registration.penalties} />}>
      <AdjustButton registration={registration} onAdjust={onAdjust} />
      <Button size="lg" icon={Square} loading={busy} className={BIG} onClick={onFinish}>{busy ? 'Finishing…' : 'Finish'}</Button>
    </TeamRow>
  )
}

function CompletedRow({ registration, wave, rank, busy, onReset, onAdjust, brand }) {
  // Base elapsed + penalties, so the order and the time shown agree.
  const elapsed = elapsedWithPenalties(registration.race_started_at, registration.race_finished_at, registration.penalties)
  return (
    <TeamRow registration={registration} wave={wave} rank={rank} brand={brand} clock={<RaceClock seconds={elapsed} penalties={registration.penalties} />}>
      <AdjustButton registration={registration} onAdjust={onAdjust} />
      <Button
        variant="ghost"
        icon={RotateCcw}
        loading={busy}
        className="min-h-[48px]"
        onClick={onReset}
        title="Clear this team's race timing (undo a mistaken press)"
        aria-label={`Reset ${registration.teams?.name || 'team'}`}
      >
        Reset
      </Button>
    </TeamRow>
  )
}
