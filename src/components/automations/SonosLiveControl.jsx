// SONOSLIVE.7 / SONOSGRP.3 — the operator control strip. Talks to
// GET  /api/sonos/now-playing?schedule_id=<id> | ?group_id=<id>  (read their
//      doc comment before touching this file — the response shape here is
//      matched exactly, not guessed)
// POST /api/sonos/control  { schedule_id | group_id, action, value? }
//
// Dual addressing: callers pass exactly ONE of `scheduleId` (a sonos_schedules
// row — the per-schedule strips) or `groupId` (a raw Sonos group id — the
// Live now section, no schedule needed). Whichever is present names the
// target in the query/body; group ids are ephemeral, so a stale one answers
// `regrouped` and `onRegrouped` lets the page refetch the household.
//
// This is for one-off "nudge it right now" actions. It never writes to
// sonos_schedules — that stays ScheduleCard/ScheduleOverride's job — so a
// live change here simply persists until the schedule's next window
// boundary, same as any manual change made from the Sonos app itself.

'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { Minus, Play, Pause, Plus, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide-react'
import { Button, Loading } from '@/components/ui'
import { isPlaying, playbackLabel } from '@/lib/sonos/playback'
import { GROUP, GROUP_TITLE, ResultLine, ROW_INPUT } from './device-parts'

const POLL_MS = 10000
const VOLUME_STEP = 5
const DEBOUNCE_MS = 250
const SQUARE = 'max-md:h-11 max-md:w-11'

const REASON_COPY = {
  not_configured: "Sonos isn't configured on this deploy.",
  not_connected: 'Sonos is not connected.',
  refresh_failed: "Sonos didn't accept the stored connection — reconnect above.",
  db_error: 'Something went wrong reading the connection.',
  unreachable: 'Sonos is not answering right now.',
  no_group: "None of this schedule's speakers are online.",
  regrouped: 'The speakers regrouped — refreshing the groups…',
}

function useNowPlaying(scheduleId, groupId) {
  const [state, setState] = useState(null)
  const [failed, setFailed] = useState(false)
  const load = useCallback(async () => {
    try {
      const query = scheduleId
        ? `schedule_id=${encodeURIComponent(scheduleId)}`
        : `group_id=${encodeURIComponent(groupId)}`
      const res = await fetch(`/api/sonos/now-playing?${query}`)
      setState(await res.json())
      setFailed(false)
    } catch {
      // A dropped poll is only worth a word while there is nothing else to
      // show; the next tick recovers.
      setFailed(true)
    }
  }, [scheduleId, groupId])

  useEffect(() => {
    let timer = null
    const stop = () => { if (timer) { clearInterval(timer); timer = null } }
    const start = () => { if (!timer) timer = setInterval(load, POLL_MS) }

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') { stop() }
      else { load(); start() }
    }

    load()
    start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => { stop(); document.removeEventListener('visibilitychange', onVisibility) }
  }, [load])

  return [state, load, failed]
}

// Coalesces held +/- presses into one relative call. Math.abs is
// deliberate — direction lives in the action name (volume_up/volume_down),
// and the server reads a negative step as a size, not an instruction to
// invert. Equal ups and downs cancel to 0 and send nothing.
function useVolumeNudge(send) {
  const pending = useRef(0)
  const timer = useRef(null)

  return useCallback((direction) => {
    pending.current += direction === 'up' ? VOLUME_STEP : -VOLUME_STEP
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const total = pending.current
      pending.current = 0
      timer.current = null
      if (!total) return
      send(total > 0 ? 'volume_up' : 'volume_down', Math.abs(total))
    }, DEBOUNCE_MS)
  }, [send])
}

export default function SonosLiveControl({ scheduleId, groupId, favorites, editable, onRegrouped }) {
  const [state, reload, pollFailed] = useNowPlaying(scheduleId, groupId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [partialFailure, setPartialFailure] = useState(false)
  // Optimistic slider value while dragging/typing, reverted on request
  // failure. Null means "show the server's reported volume".
  const [pendingVolume, setPendingVolume] = useState(null)

  // Fresh server data replaces any stale optimistic value.
  useEffect(() => { setPendingVolume(null) }, [state?.volume])

  // Debounce for onRegrouped: the poll keeps ticking every 10s while the
  // group id stays stale, and each tick answers `regrouped` again — without
  // this flag the page would refetch the household on every tick. Fire at
  // most once per stale episode; a later LIVE poll (the strip found its
  // target again, e.g. after a re-render with a fresh id) re-arms it.
  const regroupedFired = useRef(false)

  const notifyRegrouped = useCallback(() => {
    if (regroupedFired.current) return
    regroupedFired.current = true
    onRegrouped?.()
  }, [onRegrouped])

  useEffect(() => {
    if (!state) return
    if (state.success === true && state.live === false && state.reason === 'regrouped') {
      notifyRegrouped()
    } else if (state.success === true && state.live) {
      regroupedFired.current = false
    }
  }, [state, notifyRegrouped])

  const send = useCallback(async (action, value) => {
    setBusy(true); setError(null); setPartialFailure(false)
    try {
      const res = await fetch('/api/sonos/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(scheduleId ? { schedule_id: scheduleId } : { group_id: groupId }),
          action,
          ...(value !== undefined ? { value } : {}),
        }),
      })
      const j = await res.json()
      if (!res.ok || j.success === false) {
        // A stale group id: same episode-scoped notify as the poll path.
        if (j.code === 'regrouped') notifyRegrouped()
        // volume_up/volume_down are relative — a failedGroups response
        // means some groups already moved, so retrying the whole action
        // would double-apply it there. Surface a partial failure instead
        // of an auto-retry; the operator decides what to do next.
        // applied/failedGroups only carry meaning when a schedule spans
        // more than one group — on the common single-group setup a failed
        // action comes back as applied: [] and failedGroups: [theOneGroup],
        // and "changed on some speakers but not all" would be false:
        // nothing changed. Gate on applied being non-empty; otherwise fall
        // through to the plain error message below, which is accurate.
        if (j.applied?.length > 0) setPartialFailure(true)
        throw new Error(j.error || 'That did not work')
      }
      await reload()
      // reload() may return the SAME volume (clamped, or a lagging read), in which case the [state.volume] effect never fires — clear explicitly.
      setPendingVolume(null)
    } catch (e) {
      setPendingVolume(null) // revert any optimistic value shown for this action
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }, [scheduleId, groupId, reload, notifyRegrouped])

  const nudgeVolume = useVolumeNudge((action, step) => {
    const base = pendingVolume ?? state?.volume ?? 0
    const next = action === 'volume_up'
      ? Math.min(100, base + step)
      : Math.max(0, base - step)
    setPendingVolume(next) // optimistic; reverted in send() on failure
    send(action, step)
  })

  function commitVolumeSlider(e) {
    const value = Number(e.target.value)
    setPendingVolume(value)
    send('set_volume', value)
  }

  // On its own row of "Live now" the strip needs no line above it and no title.
  const wrap = scheduleId ? GROUP : ''
  const heading = scheduleId && <h4 className={`mb-1.5 ${GROUP_TITLE}`}>Live control</h4>

  if (!state) {
    return (
      <div className={wrap}>
        {heading}
        {pollFailed
          ? <p className="text-sm text-un1t-subtle">We couldn’t check what’s playing. Trying again every 10 seconds.</p>
          : <Loading inline size="sm" label="Checking what's playing…" />}
      </div>
    )
  }

  if (state.success === false || !state.live) {
    const reasonText = state.success === false
      ? (state.error || 'Something went wrong.')
      : (REASON_COPY[state.reason] || "Live control isn't available right now.")
    return (
      <div className={wrap}>
        {heading}
        <p className="text-sm text-un1t-subtle">{reasonText}</p>
      </div>
    )
  }

  const disabled = busy || !editable
  const volumeUnreadable = state.volumeFailed
  const volumeFixed = !state.volumeFailed && state.fixedVolume
  const shownVolume = pendingVolume ?? state.volume ?? 0
  const label = playbackLabel(state.playbackState)

  return (
    <div className={wrap}>
      {heading}

      {/* Readout */}
      <div className="mb-2">
        <p className="break-words text-sm font-medium text-un1t-text">
          {label}
          {state.track?.name && <> — {state.track.name}</>}
          {state.track?.artist && <span className="text-un1t-subtle"> · {state.track.artist}</span>}
        </p>
        {state.metadataFailed ? (
          // A failed metadata read looks identical to "nothing playing" —
          // both leave track/source null. Say so, low-key: the transport
          // and volume controls still work, this is just a blank readout.
          <p className="text-sm text-un1t-subtle">Track info couldn&apos;t be read</p>
        ) : (
          state.source && <p className="text-sm text-un1t-subtle">{state.source}</p>
        )}
      </div>

      {/* Transport */}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="icon" variant="secondary" className={SQUARE} icon={SkipBack} onClick={() => send('skip_previous')} disabled={disabled} title="Previous" aria-label="Previous" />
        {isPlaying(state.playbackState) ? (
          <Button size="icon" variant="secondary" className={SQUARE} icon={Pause} onClick={() => send('pause')} disabled={disabled} title="Pause" aria-label="Pause" />
        ) : (
          <Button size="icon" variant="secondary" className={SQUARE} icon={Play} onClick={() => send('play')} disabled={disabled} title="Play" aria-label="Play" />
        )}
        <Button size="icon" variant="secondary" className={SQUARE} icon={SkipForward} onClick={() => send('skip_next')} disabled={disabled} title="Next" aria-label="Next" />

        {/* Volume */}
        {volumeUnreadable ? (
          <span className="inline-flex items-center gap-1.5 text-sm text-un1t-subtle">
            <VolumeX size={16} aria-hidden="true" /> Volume couldn&apos;t be read
          </span>
        ) : volumeFixed ? (
          <span className="inline-flex items-center gap-1.5 text-sm text-un1t-subtle">
            <Volume2 size={16} aria-hidden="true" /> These speakers are set to a fixed volume
          </span>
        ) : (
          <div className="flex items-center gap-2 max-md:basis-full md:ml-3">
            <Button size="icon" variant="secondary" className={SQUARE} icon={Minus} onClick={() => nudgeVolume('down')} disabled={disabled} title="Volume down" aria-label="Volume down" />
            <input
              type="range" min="0" max="100" step="1" aria-label="Volume"
              value={shownVolume}
              onChange={(e) => setPendingVolume(Number(e.target.value))}
              onMouseUp={commitVolumeSlider}
              onTouchEnd={commitVolumeSlider}
              onKeyUp={commitVolumeSlider}
              disabled={disabled}
              className="h-11 w-24 min-w-0 flex-1 accent-un1t-accent disabled:opacity-40 md:w-32 md:flex-none"
            />
            <span className="w-7 text-right text-sm tabular-nums text-un1t-text">{shownVolume}</span>
            <Button size="icon" variant="secondary" className={SQUARE} icon={Plus} onClick={() => nudgeVolume('up')} disabled={disabled} title="Volume up" aria-label="Volume up" />
          </div>
        )}
      </div>

      {/* Favourites */}
      {favorites.length > 0 && (
        <label className="mt-3 flex max-w-full flex-wrap items-center gap-2 text-sm text-un1t-subtle">
          Play favourite
          <select
            value=""
            onChange={(e) => { if (e.target.value) send('load_favorite', e.target.value) }}
            disabled={disabled}
            className={`${ROW_INPUT} max-w-full`}
          >
            <option value="">Choose…</option>
            {favorites.map((f) => (
              <option key={f.id} value={f.id}>{f.name || f.id}</option>
            ))}
          </select>
        </label>
      )}

      {partialFailure && (
        <ResultLine tone="warn" role="alert" className="mt-2">Changed on some speakers but not all — check before trying again.</ResultLine>
      )}
      {error && !partialFailure && <ResultLine tone="error" role="alert" className="mt-2">{error}</ResultLine>}
    </div>
  )
}
