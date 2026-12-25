'use client'

// The parts the two climate cards share: the coming classes (press one to
// leave its weekly slot out), "try it now" with what happened, and the recent
// activity. The cards keep their own timing, settings and requests.

import { Play, Zap } from 'lucide-react'
import { Button, Loading } from '@/components/ui'
import { slotKey } from '@/lib/class-climate'
import { formatRecordTime, zoneCity } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'
import { ExcludedSlots, GroupHead } from './card-parts'
import { GROUP, ResultLine } from './device-parts'

// TZ.16 (D3 = A) — class and history times in the studio's zone (`timezone`),
// abbreviation only when the browser is elsewhere.
export function fmtClassTime(iso, zone, viewerZone = null) {
  if (!iso) return ''
  try {
    return formatRecordTime(new Date(iso), zone, {
      weekday: 'short', day: '2-digit', month: 'short',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }, 'en-IE', viewerZone)
  } catch { return iso }
}

const NUMBER = 'tabular-nums'

/** `list` is { rows, loading, failed }. */
export function ClimateSchedule({ list, timezone, excludedSlots, onToggleSlot, filtered, classMatches, onRefresh }) {
  const viewerZone = useViewerZone()
  return (
    <div className="space-y-2">
      <GroupHead title="Upcoming classes (from Glofox)" onRefresh={onRefresh} refreshing={list.loading} />
      <p className="text-sm text-un1t-subtle">
        Press a class to leave its weekly time slot out. Times in {zoneCity(timezone)}. Changes apply when you save.
      </p>
      <ExcludedSlots slots={excludedSlots} onToggle={onToggleSlot} />
      {list.failed && <ResultLine tone="error" role="alert">The class list could not be loaded. Press Refresh to try again.</ResultLine>}
      {list.rows.length === 0 && !list.loading && !list.failed && (
        <p className="text-sm text-un1t-subtle">No classes synced yet. The list refreshes every 15&nbsp;minutes, or press “Run schedule check now”.</p>
      )}
      {list.rows.length > 0 && (
        <ul className="max-h-72 divide-y divide-un1t-border overflow-y-auto border-y border-un1t-border">
          {list.rows.map((c) => {
            const key = slotKey(c.starts_at, timezone)
            const excluded = excludedSlots.includes(key)
            const runs = !excluded && classMatches(c.name)
            return (
              <li key={c.glofox_event_id}>
                <button type="button" onClick={() => onToggleSlot(key)} aria-pressed={excluded}
                  title={excluded ? 'Left out. Press to include it again' : 'Press to leave this weekly time slot out'}
                  className={`flex min-h-[44px] w-full flex-wrap items-center gap-x-3 px-1 py-1.5 text-left text-sm hover:bg-un1t-control ${runs ? 'text-un1t-text' : 'text-un1t-subtle'}`}>
                  <span className={`${NUMBER} w-36 shrink-0`}>{fmtClassTime(c.starts_at, timezone, viewerZone)}</span>
                  <span className={`min-w-0 flex-[1_1_120px] break-words font-medium ${excluded ? 'line-through' : ''}`}>{c.name || 'Class'}</span>
                  {excluded && <span className="font-medium text-tone-apricot-ink">Left out</span>}
                  {!excluded && !runs && <span>Not one of your classes</span>}
                  {runs && typeof c.capacity === 'number' && <span className="text-un1t-subtle">{c.capacity} places</span>}
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <p className="text-sm text-un1t-subtle">
        {filtered ? 'Runs only for the classes you named' : 'Runs for every class'}
        {excludedSlots.length ? `, except ${excludedSlots.length} slot${excludedSlots.length === 1 ? '' : 's'} left out` : ''}.
      </p>
    </div>
  )
}

const ACTION_WORDS = { fired: 'Turned on', skipped: 'Already on', would_fire: 'Would turn on' }

/** "Try it now". `run` is what the card's last press answered. */
export function ClimateTests({ run, disabled, onRun, onTest, nothingDue }) {
  const off = run?.phase === 'running' || disabled
  return (
    <div className={`${GROUP} space-y-3`}>
      <p className="text-sm text-un1t-subtle">Try it without waiting for a class:</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" className="max-md:h-11" icon={Play} onClick={() => onRun(false)} disabled={off}>Run schedule check now</Button>
        <Button variant="secondary" size="sm" className="max-md:h-11" icon={Zap} onClick={onTest} disabled={off}>Test AC now</Button>
        <Button variant="ghost" size="sm" className="max-md:h-11" onClick={() => onRun(true)} disabled={off}>Preview only</Button>
      </div>
      {run?.phase === 'running' && <Loading inline size="sm" label="Working…" />}
      {run?.phase === 'error' && <ResultLine tone="error" role="alert">{run.message}</ResultLine>}
      {run?.phase === 'tested' && run.tests.map((t, i) => (
        <ResultLine key={i} tone={t.ok ? 'ok' : 'warn'}>
          {t.label}: {t.ok ? (t.error || 'on') : `not turned on${t.error ? `. ${t.error}` : ''}`}
        </ResultLine>
      ))}
      {run?.phase === 'done' && (
        <div className="space-y-1">
          {/* REGISTRYREAD.1b: a failed settings read is not "not connected".
              The sync was skipped, but the runner still read the stored
              class_occurrences, i.e. the last synced timetable. */}
          {run.glofox_settings_unreadable
            ? <ResultLine tone="warn">Couldn&apos;t read this studio&apos;s Glofox settings just now. The schedule wasn&apos;t refreshed, so this run used the last known timetable.</ResultLine>
            : !run.glofox_configured && <ResultLine tone="warn">Glofox isn&apos;t connected, so there is no schedule to check.</ResultLine>}
          {(run.glofox_configured || run.glofox_settings_unreadable) && (run.planned?.length || 0) === 0 && (
            <ResultLine tone="quiet">{nothingDue}</ResultLine>
          )}
          {(run.actions || []).map((a, i) => (
            <ResultLine key={i} tone={a.status === 'fired' ? 'ok' : a.status === 'failed' ? 'error' : 'quiet'}>
              {ACTION_WORDS[a.status] || String(a.status || '').replace(/_/g, ' ')} for {a.class_name || a.glofox_event_id}{a.error ? `: ${a.error}` : ''}
            </ResultLine>
          ))}
          {(run.errors || []).map((e, i) => <ResultLine key={`e${i}`} tone="warn">{e}</ResultLine>)}
        </div>
      )}
    </div>
  )
}

const HISTORY = { fired: ['Turned on', 'text-tone-mint-ink'], failed: ['Failed', 'text-tone-rose-ink'] }

/** What the scheduled job actually did. `list` is { rows, loading, failed }. */
export function ClimateActivity({ list, timezone, onRefresh }) {
  const viewerZone = useViewerZone()
  return (
    <div className={`${GROUP} space-y-2`}>
      <GroupHead title="Recent activity" onRefresh={onRefresh} refreshing={list.loading} />
      {list.failed && <ResultLine tone="error" role="alert">The recent activity could not be loaded. Press Refresh to try again.</ResultLine>}
      {list.rows.length === 0 && !list.loading && !list.failed && (
        <p className="text-sm text-un1t-subtle">
          Nothing yet. Each time this turns the AC on for a class, skips one or fails, it shows here.
        </p>
      )}
      {list.rows.length > 0 && (
        <ul className="max-h-64 divide-y divide-un1t-border overflow-y-auto border-y border-un1t-border">
          {list.rows.map((h, i) => {
            const [word, tone] = HISTORY[h.status] || ['Skipped', 'text-un1t-subtle']
            return (
              <li key={i} className="flex flex-wrap gap-x-3 px-1 py-2 text-sm">
                <span className={`${NUMBER} w-36 shrink-0 text-un1t-subtle`}>{fmtClassTime(h.fired_at, timezone, viewerZone)}</span>
                <span className={`shrink-0 font-medium ${tone}`}>{word}</span>
                <span className="min-w-0 flex-[1_1_180px] break-words text-un1t-text">
                  {h.class_name || h.glofox_event_id}{h.device_label ? ` · ${h.device_label}` : ''}
                  {h.status === 'failed' && h.error ? `: ${h.error}` : ''}
                  {h.status === 'skipped' && h.reason ? `: ${String(h.reason).replace(/_/g, ' ')}` : ''}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
