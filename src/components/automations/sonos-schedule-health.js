// What a music schedule's row says about itself, and the studio-clock helpers
// its card uses. Pure: no fetch, no React.
import { dayStrIn, nextLocalMidnightMs } from '@shared/zoned-time'
// Pure, no I/O — the exact function planAction (src/lib/sonos/groups.js) calls
// via resolveServeWindows to decide whether a window is open right now. Reused
// here (not re-implemented) so the health indicator below can never compute a
// different answer to "is a window active?" than the cron itself does.
import { resolveServeWindows } from '@/lib/schedule/desired-state'
import { playbackLabel } from '@/lib/sonos/playback'

export const clampVolume = (v) => Math.max(0, Math.min(100, Math.round(Number(v)) || 0))

// SONOSPLAYERVOL.1 — a window's optional per-speaker levels, read for the
// editor and the read-only summary. `players` resolves ids to names; an id
// Sonos no longer reports is shown raw rather than dropped, so an operator
// can see what the row still carries.
export function speakerVolumeEntries(win, players) {
  const pv = win?.player_volumes
  if (!pv || typeof pv !== 'object' || Array.isArray(pv)) return []
  return Object.entries(pv)
    .filter(([, v]) => Number.isFinite(Number(v)))
    .map(([id, v]) => ({ id, name: players.find((p) => p.id === id)?.name || id, volume: clampVolume(v) }))
}

// A schedule time in the studio's zone ("Sun 08 Mar, 06:00"). Exported for
// the TZ.10 tests. The old Dublin-only formatter with the zone as a parameter
// (toLocaleString, not formatInZone, so even an unparseable value still reads
// "Invalid Date" exactly as before): a Europe/Dublin studio sees no change.
export function fmtScheduleTime(iso, zone) {
  if (!iso) return ''
  try {
    return new Date(iso).toLocaleString('en-IE', {
      timeZone: zone, weekday: 'short', day: '2-digit', month: 'short',
      hour: '2-digit', minute: '2-digit', hour12: false,
    })
  } catch { return iso }
}

// True while a suppression override is in force. Pulled out so both the
// health indicator below and ScheduleOverride's own "live" check read the
// identical condition — duplicating it inline twice is how the two would
// eventually drift (one gets a grace period added, the other doesn't).
// Mirrors planAction's own check exactly (src/lib/sonos/groups.js).
export function isOverrideLive(override, nowMs) {
  return Boolean(override?.state === 'off' && override.until && new Date(override.until).getTime() > nowMs)
}

// Health indicator — mirrors the Homey device page's staleness dots
// (recovered from the deleted TapoDevicesClient.jsx's stateDot()). Tapo's
// fixed 5min/30min-since-last-seen thresholds do NOT transfer here: a Tapo
// device is polled continuously, so silence itself is the fault. This cron
// applies a window's open action exactly ONCE when it opens and its close
// exactly ONCE when it closes (planAction, src/lib/sonos/groups.js) and
// deliberately does nothing in between — so on a perfectly healthy schedule
// `last_state.at` can sit hours old (a window that closed last night has
// nothing to report until its next open). A fixed age threshold would cry
// wolf every single morning, which is the opposite of what this is for.
//
// So this asks a narrower question than "is last_state.at recent?" — it
// asks "is NOW inside a window that should already have been opened?",
// reusing resolveServeWindows (the reconcile's own window resolver) fed the
// same device-shaped object planAction builds, so it can never disagree
// with the cron about which window is active.
//   - Inside an active window, `last_state.at` should be at/after the
//     window's start, allowing a little grace for the per-minute cron's
//     own tick lag. If it isn't, the open is either about to land or
//     stuck. `last_state.at` rather than `last_applied.at` because it is
//     stamped on EVERY applied action, open and close alike, so it is the
//     better freshness signal for "is this schedule being serviced".
//     (Run-now used to clear `last_applied` and leave `last_state`, which
//     was the original reason for the split; SONOSLIVE.6 changed it to
//     write both together, so the two no longer diverge — but the reason
//     above still stands on its own.)
//   - Outside any window — including because the schedule is off, or an
//     override is suppressing it — going quiet is the NORMAL state. There
//     is no "should have acted" fact to check there, so the indicator only
//     ever reports what IS known (when it last acted), never a liveness
//     guarantee the data can't back up.
const HEALTH_GRACE_MS = 3 * 60_000
// ^ a couple of missed per-minute cron ticks (a redeploy, a slow tick) —
// not evidence of anything wrong yet.
const HEALTH_OVERDUE_MS = 10 * 60_000
// ^ past this, "the cron just hasn't ticked" stops being a plausible
// explanation and it's worth telling the operator to go look.

// `zone` is the schedule location's IANA zone, the one the cron plans in.
export function scheduleHealth(schedule, nowMs, zone) {
  const fmt = (v) => fmtScheduleTime(v, zone)
  const lastAtIso = schedule.last_state?.at || null
  const lastAtMs = lastAtIso ? Date.parse(lastAtIso) : NaN
  const hasLastAt = Number.isFinite(lastAtMs)
  // Through playbackLabel, not raw: last_state.playback_state holds Sonos's
  // own enum (PLAYBACK_STATE_PLAYING), and interpolating it directly put
  // that string in front of the operator.
  const playbackSuffix = schedule.last_state?.playback_state
    ? ` (Sonos reports ${playbackLabel(schedule.last_state.playback_state).toLowerCase()})` : ''

  const overridden = isOverrideLive(schedule.override, nowMs)
  const dateStr = dayStrIn(nowMs, zone)
  const windows = resolveServeWindows(
    { enabled: true, schedule_mode: 'fixed', fixed_windows: Array.isArray(schedule.windows) ? schedule.windows : [] },
    dateStr,
    [],
    zone,
  )
  // Only look for an active window when the schedule could actually be
  // acting on one — disabled or overridden, the cron does nothing, so
  // there is nothing to be "overdue" about.
  const active = (schedule.enabled && !overridden)
    ? windows.find((w) => nowMs >= w.on_at && nowMs < w.off_at)
    : null

  if (active) {
    if (hasLastAt && lastAtMs >= active.on_at - HEALTH_GRACE_MS) {
      return { tone: 'green', label: 'Playing', detail: `Last acted ${fmt(lastAtIso)}${playbackSuffix}.` }
    }
    if (nowMs - active.on_at > HEALTH_OVERDUE_MS) {
      return {
        tone: 'red',
        label: 'Should be playing — not applied',
        detail: `This window opened at ${fmt(active.on_at)} and nothing has been recorded since. Check the sonos-reconcile cron and the Sonos connection.`,
      }
    }
    return {
      tone: 'amber',
      label: 'Window just opened',
      detail: `Opened at ${fmt(active.on_at)} — waiting for the per-minute cron to apply it.`,
    }
  }

  if (overridden) {
    return {
      tone: 'grey',
      label: 'Overridden',
      detail: `Deliberately left alone until ${fmt(schedule.override.until)} — see Override above.`,
    }
  }

  if (!hasLastAt) return { tone: 'grey', label: 'Not applied yet', detail: null }

  return {
    tone: 'grey',
    label: `Last acted ${fmt(lastAtIso)}`,
    detail: `No window is open right now, so this only shows when the schedule last did something — it doesn't prove the cron is still running.${playbackSuffix}`,
  }
}

// "Leave the music alone until midnight [tonight]" — the design spec's own
// suggested preset. Always the NEXT local midnight IN THE STUDIO'S ZONE (the
// one the cron reads the override against), via the shared zone helpers —
// never hand-roll this with local Date math (the CLAUDE.md timezone
// invariant: never mix local-time Date parsing with toISOString()
// formatting). nextLocalMidnightMs is strictly after `now`, so even just past
// midnight "tonight" means the coming one.
export function untilMidnightTonightIso(zone, nowMs = Date.now()) {
  return new Date(nextLocalMidnightMs(nowMs, zone)).toISOString()
}

// The shorter presets are plain durations from now — no wall clock
// involved, so no DST handling needed.
export function hoursFromNowIso(hours) {
  return new Date(Date.now() + hours * 3600_000).toISOString()
}
