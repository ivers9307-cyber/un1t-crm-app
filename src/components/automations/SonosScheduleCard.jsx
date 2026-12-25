// One music schedule: its name and on/off switch, what is playing, the
// override, its speakers and windows, and Save / Run now / Delete.

'use client'

import { useState } from 'react'
import { Play, X, Trash2 } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import { INPUT, chipClasses } from '@/components/field-classes'
import SonosLiveControl from './SonosLiveControl'
// SHELLY-UI.1 — the day pills / on-off times / add / remove block, shared
// with the Shelly plug surface. Sonos's volume + favourite controls stay
// here and go in through renderExtra/summaryExtra.
import WindowsEditor from './WindowsEditor'
import { GROUP, GROUP_TITLE, ResultLine, ROW_INPUT, TOUCH } from './device-parts'
import {
  clampVolume, fmtScheduleTime, hoursFromNowIso, isOverrideLive, scheduleHealth, speakerVolumeEntries, untilMidnightTonightIso,
} from './sonos-schedule-health'

const MAX_WINDOWS = 16 // mirrors SchedulePayload's windows.max(16) in the API
const DEFAULT_VOLUME = 30

// scheduleHealth's grades as tags.
const HEALTH_TAG = { green: 'mint', amber: 'apricot', red: 'rose', grey: 'neutral' }

export default function SonosScheduleCard({ schedule, zone, players, favorites, onReload, editable }) {
  const [name, setName] = useState(schedule.name || '')
  const [enabled, setEnabled] = useState(Boolean(schedule.enabled))
  const [playerIds, setPlayerIds] = useState(Array.isArray(schedule.player_ids) ? schedule.player_ids : [])
  const [windows, setWindows] = useState(Array.isArray(schedule.windows) ? schedule.windows : [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [saved, setSaved] = useState(false)
  const [runState, setRunState] = useState(null) // null | 'running' | 'done' | { warning, prevAt } | { error }
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState(null)

  const hasPlayers = players.length > 0
  const hasFavorites = favorites.length > 0
  const canEnable = hasPlayers && playerIds.length > 0 && windows.length > 0
  // A speaker this schedule still names but Sonos no longer reports (removed
  // or renamed on the system) — surfaced so it isn't silently unpickable.
  const unknownPlayerIds = playerIds.filter((id) => !players.some((p) => p.id === id))
  // The schedule's selected speakers, in player_ids order, resolved to names
  // for the per-speaker volume rows (SONOSPLAYERVOL.1). Unknown ids still
  // appear (raw) so a stored level for one is visible, not silently kept.
  const selectedPlayers = playerIds.map((id) => players.find((p) => p.id === id) || { id, name: id })

  function togglePlayer(id) {
    setPlayerIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))
    setSaved(false)
  }

  async function save(nextEnabled) {
    setBusy(true); setError(null); setSaved(false)
    try {
      const res = await fetch(`/api/sonos/schedules/${schedule.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim() || 'Studio music',
          player_ids: playerIds,
          enabled: nextEnabled,
          windows: windows.map((w) => {
            // SONOSPLAYERVOL.1 — only the schedule's selected speakers travel;
            // a level for a speaker since deselected is dropped here rather
            // than left to accumulate on the row.
            const pv = Object.fromEntries(
              playerIds
                .filter((id) => w.player_volumes && Number.isFinite(Number(w.player_volumes[id])))
                .map((id) => [id, clampVolume(w.player_volumes[id])]),
            )
            return {
              days: w.days,
              on: w.on,
              off: w.off,
              volume: clampVolume(w.volume),
              favorite_id: w.favorite_id,
              ...(Object.keys(pv).length ? { player_volumes: pv } : {}),
            }
          }),
        }),
      })
      const j = await res.json()
      if (!res.ok || j.success === false) throw new Error(j.error || 'Save failed')
      setEnabled(nextEnabled)
      setSaved(true)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  async function runNow() {
    setRunState('running')
    try {
      const res = await fetch(`/api/sonos/schedules/${schedule.id}/run-now`, { method: 'POST' })
      const j = await res.json()
      if (!res.ok || j.success === false) throw new Error(j.error || 'Run failed')
      if (j.warning) {
        // SONOSAPPLY.4 — success:true + warning is "the music IS playing, the
        // record did not save" (apply.js reason:'stamp'). Not the same as a
        // clean done: the cron will re-open it, restarting the playlist,
        // until the write lands. `prevAt` snapshots last_state.at as it was
        // at this response; the render clears the warning as soon as ANY
        // later server write moves it off that value — otherwise it would
        // sit under a green health chip. No clocks are compared, so client
        // skew can neither stick the warning nor hide it.
        setRunState({ warning: j.warning, prevAt: schedule.last_state?.at ?? null })
      } else {
        setRunState('done')
        setTimeout(() => setRunState((s) => (s === 'done' ? null : s)), 5000)
      }
      onReload()
    } catch (e) {
      setRunState({ error: e.message })
    }
  }

  async function doDelete() {
    setDeleting(true); setDeleteError(null)
    try {
      const res = await fetch(`/api/sonos/schedules/${schedule.id}`, { method: 'DELETE' })
      const j = await res.json()
      if (!res.ok || j.success === false) throw new Error(j.error || 'Delete failed')
      await onReload()
    } catch (e) {
      setDeleteError(e.message)
      setDeleting(false)
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-un1t-border bg-un1t-bg p-4 green:rounded-[16px] sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <label className="min-w-0 flex-[1_1_220px] text-sm font-medium text-un1t-text md:max-w-md">
          Name
          <input type="text" value={name} onChange={(e) => { setName(e.target.value); setSaved(false) }}
            placeholder="e.g. Weekday classes" disabled={!editable}
            className={`${INPUT} mt-1 w-full`} />
        </label>
        <div className="flex min-h-[44px] shrink-0 items-center gap-3">
          <span className={`text-sm font-semibold ${enabled ? 'text-tone-mint-ink' : 'text-un1t-subtle'}`}>
            {enabled ? 'On' : 'Off'}
          </span>
          <button
            type="button"
            onClick={() => save(!enabled)}
            disabled={busy || !editable || (!enabled && !canEnable)}
            aria-pressed={enabled}
            aria-label={enabled ? 'Turn schedule off' : 'Turn schedule on'}
            title={!editable ? "Sonos isn't reachable — reconnect to edit" : (!enabled && !canEnable ? 'Pick at least one speaker and add a window to enable' : (enabled ? 'Turn off' : 'Turn on'))}
            className="grid h-11 w-14 place-items-center rounded-lg disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className={`inline-flex h-7 w-12 items-center rounded-full transition ${enabled ? 'bg-un1t-accent' : 'bg-un1t-muted'}`}>
              <span className={`h-[22px] w-[22px] rounded-full bg-un1t-bg shadow-sm transition ${enabled ? 'translate-x-[23px]' : 'translate-x-[3px]'}`} />
            </span>
          </button>
        </div>
      </div>

      <SonosLiveControl scheduleId={schedule.id} favorites={favorites} editable={editable} />

      <ScheduleOverride scheduleId={schedule.id} override={schedule.override} zone={zone} onReload={onReload} editable={editable} />

      {/* Speakers */}
      <div className={GROUP}>
        <h4 className={`mb-2 ${GROUP_TITLE}`}>Speakers</h4>
        {editable ? (
          <>
            {!hasPlayers && <p className="text-sm text-un1t-subtle">No speakers available yet.</p>}
            <div className="flex flex-wrap gap-2">
              {players.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => togglePlayer(p.id)}
                  aria-pressed={playerIds.includes(p.id)}
                  className={chipClasses(playerIds.includes(p.id))}
                >
                  {p.name || p.id}
                </button>
              ))}
              {unknownPlayerIds.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => togglePlayer(id)}
                  title="Not reported by Sonos any more — click to remove it from this schedule"
                  className="inline-flex min-h-[44px] max-w-full items-center gap-1.5 break-all rounded-full bg-tone-apricot px-3 text-left text-sm text-tone-apricot-ink md:min-h-[34px]"
                >
                  {id} (unknown) <X size={14} className="shrink-0" aria-hidden="true" />
                </button>
              ))}
            </div>
          </>
        ) : (
          // No live Sonos data to resolve ids to names or to tell a known
          // speaker from a removed one while unreachable — showing the
          // "(unknown)" label here would be a claim this data can't back up,
          // so just list what the schedule targets.
          <div className="flex flex-wrap gap-2">
            {playerIds.length === 0
              ? <p className="text-sm text-un1t-subtle">No speakers configured.</p>
              : playerIds.map((id) => (
                <Tag key={id} className="whitespace-normal break-all">{id}</Tag>
              ))}
          </div>
        )}
      </div>

      {/* Windows — days/times/add/remove live in the shared editor
          (SHELLY-UI.1); the volume + favourite controls are the only part
          that is Sonos's, so they go in through renderExtra/summaryExtra. */}
      <div className={GROUP}>
      <WindowsEditor
        windows={windows}
        onChange={(next) => { setWindows(next); setSaved(false) }}
        editable={editable}
        max={MAX_WINDOWS}
        defaultWindowExtra={() => ({ volume: DEFAULT_VOLUME, favorite_id: favorites[0]?.id || '' })}
        addDisabled={!hasFavorites}
        addDisabledTitle="Save a favourite in the Sonos app first"
        renderExtra={(win, i, setWindowField) => (
          <>
            <label className="inline-flex max-w-full items-center gap-2 text-sm text-un1t-subtle">
              Volume
              <input type="range" min="0" max="100" value={win.volume}
                onChange={(e) => setWindowField(i, 'volume', Number(e.target.value))}
                className="h-11 w-32 accent-un1t-accent md:h-6 md:w-28" />
              <span className="w-7 text-right tabular-nums text-un1t-text">{win.volume}</span>
            </label>
            <label className="inline-flex max-w-full items-center gap-2 text-sm text-un1t-subtle">
              Favourite
              <select value={win.favorite_id} onChange={(e) => setWindowField(i, 'favorite_id', e.target.value)}
                className={`${ROW_INPUT} max-w-[220px]`}>
                {favorites.length === 0 && <option value="">No favourites available</option>}
                {win.favorite_id && !favorites.some((f) => f.id === win.favorite_id) && (
                  <option value={win.favorite_id}>{win.favorite_id} (not found)</option>
                )}
                {favorites.map((f) => (
                  <option key={f.id} value={f.id}>{f.name || f.id}</option>
                ))}
              </select>
            </label>
            {/* SONOSPLAYERVOL.1 — a level per selected speaker, on top of the
                window volume. Shown once the schedule has two or more
                speakers (with one, the window volume IS that speaker). A
                speaker with no level of its own follows the window volume
                and says so; "Reset" puts it back. The row takes the full
                width of the flex container so it sits under the controls. */}
            {selectedPlayers.length >= 2 && (
              <div className="basis-full space-y-1.5 border-t border-un1t-border pt-3">
                <p className="text-sm font-semibold text-un1t-text">
                  Speaker volumes
                  <span className="ml-1 font-normal text-un1t-subtle">— optional; a speaker without its own level plays at the window volume</span>
                </p>
                {selectedPlayers.map((p) => {
                  const pv = win.player_volumes && typeof win.player_volumes === 'object' ? win.player_volumes : {}
                  const custom = Number.isFinite(Number(pv[p.id]))
                  const level = custom ? clampVolume(pv[p.id]) : clampVolume(win.volume)
                  const setLevel = (next) => setWindowField(i, 'player_volumes', { ...pv, [p.id]: next })
                  const reset = () => {
                    const rest = { ...pv }
                    delete rest[p.id]
                    setWindowField(i, 'player_volumes', rest)
                  }
                  return (
                    <div key={p.id} className="flex flex-wrap items-center gap-x-3 text-sm text-un1t-subtle">
                      <span className="w-28 truncate text-un1t-text" title={p.name || p.id}>{p.name || p.id}</span>
                      <input type="range" min="0" max="100" value={level}
                        aria-label={`${p.name || p.id} volume`}
                        onChange={(e) => setLevel(Number(e.target.value))}
                        className="h-11 w-32 accent-un1t-accent md:h-6 md:w-28" />
                      <span className="tabular-nums w-7 text-right text-un1t-text">{level}</span>
                      {custom ? (
                        <Button size="sm" variant="ghost" className={TOUCH} onClick={reset}>Reset</Button>
                      ) : (
                        <span>window volume</span>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </>
        )}
        summaryExtra={(win) => {
          // Read-only: no live favourites to resolve a name from, so show
          // the raw id rather than a "(not found)" label this data can't
          // support while unreachable. Speaker names come from the last
          // household read, if any.
          const sv = speakerVolumeEntries(win, players)
          return (
            <>
              {' · '}volume {win.volume} · favourite {win.favorite_id || '(none)'}
              {sv.length > 0 && <> · speakers: {sv.map((e) => `${e.name} ${e.volume}`).join(', ')}</>}
            </>
          )
        }}
      />
      </div>

      {editable && (
        <div className={`${GROUP} flex flex-wrap items-center gap-2`}>
          <Button size="sm" className={`${TOUCH} min-w-[72px]`} onClick={() => save(enabled)} loading={busy}>{busy ? 'Saving…' : 'Save'}</Button>
          {saved && <span role="status" className="text-sm font-medium text-tone-mint-ink">Saved ✓</span>}

          <Button size="sm" variant="secondary" className={TOUCH} icon={Play} onClick={runNow} loading={runState === 'running'} disabled={!enabled}
            title={!enabled ? 'Turn the schedule on first' : "Reapplies the currently-active window's volume + favourite"}>
            Run now
          </Button>
        </div>
      )}
      {editable && error && <ResultLine tone="error" role="alert">{error}</ResultLine>}
      {editable && runState === 'done' && (
        <ResultLine role="status">Applied — the active window is playing now.</ResultLine>
      )}
      {editable && runState?.warning && (schedule.last_state?.at ?? null) === runState.prevAt && (
        <ResultLine tone="warn" role="status">{runState.warning}. Sonos is playing; the schedule will re-apply and record it within a minute.</ResultLine>
      )}
      {editable && runState?.error && <ResultLine tone="error" role="alert">{runState.error}</ResultLine>}

      {(() => {
        const health = scheduleHealth(schedule, Date.now(), zone)
        return (
          <div className="space-y-1">
            <Tag tone={HEALTH_TAG[health.tone] || 'neutral'} className="whitespace-normal">{health.label}</Tag>
            {health.detail && <p className="max-w-prose text-sm text-un1t-subtle">{health.detail}</p>}
          </div>
        )
      })()}

      {editable && (
        <div className={GROUP}>
          {!confirmDelete && (
            <Button size="sm" variant="ghost" className={TOUCH} icon={Trash2} onClick={() => setConfirmDelete(true)}>Delete schedule</Button>
          )}
          {confirmDelete && (
            <div className="flex flex-wrap items-center gap-2 text-sm text-un1t-text">
              <span className="min-w-0 break-words max-md:basis-full">Delete &quot;{schedule.name || 'this schedule'}&quot;?</span>
              <Button size="sm" variant="danger" className={TOUCH} onClick={doDelete} loading={deleting}>{deleting ? 'Deleting…' : 'Yes, delete'}</Button>
              <Button size="sm" variant="ghost" className={TOUCH} onClick={() => setConfirmDelete(false)} disabled={deleting}>Cancel</Button>
            </div>
          )}
          {deleteError && <ResultLine tone="error" role="alert" className="mt-1">{deleteError}</ResultLine>}
        </div>
      )}
    </div>
  )
}

// Suppresses the schedule's boundary actions for a bounded period — for a
// private event or filming. Deliberately NOT a pause: it never touches
// playback, only whether the cron opens/closes a window (see planAction's
// own comments in src/lib/sonos/groups.js). `override` is read straight off
// the schedule prop rather than copied into local state — same as
// last_applied/last_state above, it's server-driven, refreshed via onReload
// (and the 60s poll in SonosScheduleInner). Liveness is recomputed inline on
// every render, never cached, so an expired override stops showing as live
// the moment it's rendered again, with no timer of its own required — and it
// mirrors planAction's own check exactly: state === 'off' && until && until
// (as ms) is still in the future.
function ScheduleOverride({ scheduleId, override, zone, onReload, editable }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const live = isOverrideLive(override, Date.now())

  // Nothing to show and nothing editable can be done — Sonos being
  // unreachable disables setting/clearing an override same as every other
  // edit (see the `canEdit`/`editable` split above), and there is no live
  // override to display read-only either.
  if (!live && !editable) return null

  // Always PATCHes `override` alone — never name/player_ids/enabled/windows
  // — so this can never clobber a save in flight, and never the reverse.
  async function patchOverride(value) {
    setBusy(true); setError(null)
    try {
      const res = await fetch(`/api/sonos/schedules/${scheduleId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ override: value }),
      })
      const j = await res.json()
      if (!res.ok || j.success === false) throw new Error(j.error || 'Could not update the override')
      await onReload()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={GROUP}>
      <h4 className={`mb-1 ${GROUP_TITLE}`}>Override</h4>

      {live ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Tag tone="apricot" className="whitespace-normal">Leaving the music alone until {fmtScheduleTime(override.until, zone)}</Tag>
            {editable && (
              <Button size="sm" variant="secondary" className={TOUCH} onClick={() => patchOverride(null)} disabled={busy}>
                {busy ? 'Clearing…' : 'Clear override'}
              </Button>
            )}
          </div>
          <p className="mt-2 max-w-prose text-sm text-un1t-subtle">
            Not pausing anything — if music is already playing, it keeps playing. This only stops the
            schedule opening or closing a window until then.
          </p>
        </>
      ) : (
        <>
          <p className="mb-3 max-w-prose text-sm text-un1t-subtle">
            Stop this schedule opening or closing a window for a while — for a private event or filming.
            It doesn&apos;t touch playback: if music is already playing, it keeps playing; this only stops
            the CRM acting until the override ends.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-un1t-text max-md:basis-full">Leave the music alone</span>
            <button
              type="button"
              disabled={busy}
              title="Leave the music alone until midnight tonight"
              onClick={() => patchOverride({ state: 'off', until: untilMidnightTonightIso(zone) })}
              className={`${chipClasses(false)} disabled:opacity-50`}
            >
              until midnight
            </button>
            <button
              type="button"
              disabled={busy}
              title="Leave the music alone for 1 hour"
              onClick={() => patchOverride({ state: 'off', until: hoursFromNowIso(1) })}
              className={`${chipClasses(false)} disabled:opacity-50`}
            >
              for 1 hour
            </button>
            <button
              type="button"
              disabled={busy}
              title="Leave the music alone for 3 hours"
              onClick={() => patchOverride({ state: 'off', until: hoursFromNowIso(3) })}
              className={`${chipClasses(false)} disabled:opacity-50`}
            >
              for 3 hours
            </button>
          </div>
        </>
      )}

      {error && <ResultLine tone="error" role="alert" className="mt-2">{error}</ResultLine>}
    </div>
  )
}
