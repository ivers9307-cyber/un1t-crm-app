// AcControlPanel — list of AC devices the active staffer can
// control at the active location. Drops into the Studio Management
// page next to the door unlock list.
//
// STUDIO-AC-DEVICES.3 — rewritten from the single-AC original.
// Reads /api/studio-management/ac/devices (already allowlist-
// filtered server-side) and renders one row per device. Each
// row polls /api/studio-management/ac/devices/[id] independently
// for live vendor state + active session.
//
// Row states (per device):
//   - Idle:    "Turn on" button.
//   - Active:  countdown + Turn-off + Extend.
//   - Error:   a note on that unit; the rest of the panel keeps
//              working so a Sensibo blip doesn't take down the
//              bathroom AC list.

'use client'

import { useEffect, useRef, useState } from 'react'
import { formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'
import { Power, Plus, Snowflake } from 'lucide-react'
import { Button, EmptyState, Loading, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { useAsk } from '@/components/use-ask'

const POLL_INTERVAL_MS = 30_000

/**
 * Poll on an interval, but only while the tab is actually visible,
 * and re-fetch immediately on becoming visible again.
 *
 * SENSIBO-RATE.1 follow-up. Until mig 580 each of these polls was a
 * LIVE vendor call, so a forgotten background tab sat there burning
 * Sensibo's burst budget around the clock — which is how the AC
 * crons found nothing left when they needed to act. It reads the DB
 * now, so this is no longer load-bearing for the vendor; it is just
 * correct — a hidden tab has nothing to render, and the refresh on
 * return means the operator never looks at a stale card.
 *
 * `load` is held in a ref so a caller can pass a fresh closure every
 * render without resetting the interval.
 */
function useVisiblePoll(load, deps) {
  const ref = useRef(load)
  // Assigned in an effect, not during render — writing a ref during
  // render is a React Compiler violation ("Cannot access refs during
  // render") and eslint fails the build on it.
  useEffect(() => { ref.current = load })
  useEffect(() => {
    const run = () => { if (!document.hidden) ref.current() }
    run()
    const timer = setInterval(run, POLL_INTERVAL_MS)
    const onVisibility = () => { if (!document.hidden) ref.current() }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}

/**
 * "as of HH:MM" for a cached vendor reading. The state shown in the
 * panel comes from ac_devices.last_state — refreshed by the
 * ac-external-rule cron every 5 min and written immediately on every
 * CRM-initiated change — so it must not be labelled "Live".
 */
//
// TZ.16 (D3 = A) — in the studio's zone (the list route's `timezone`), with
// its abbreviation only when that differs from the viewer's.
export function asOfLabel(iso, zone, viewerZone = null) {
  if (!iso) return null
  const t = new Date(iso)
  if (Number.isNaN(t.getTime())) return null
  return formatRecordTime(t, zone, { hour: '2-digit', minute: '2-digit' }, 'en-IE', viewerZone)
}

export default function AcControlPanel() {
  const [devices, setDevices] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [zone, setZone] = useState(null) // the studio's zone, from the list route

  async function load() {
    try {
      const r = await fetch('/api/studio-management/ac/devices', { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setLoadError(j.error || `Failed to load (${r.status})`)
        return
      }
      setLoadError(null)
      setDevices(j.data || [])
      setZone(j.timezone || null)
    } catch (e) {
      setLoadError(e.message || 'Network error')
    }
  }

  // Re-fetch the LIST every 30s in case a master enables / disables a
  // device while staff are on the page. Individual device cards drive
  // their own state polls. Paused while the tab is hidden.
  useVisiblePoll(load, [])

  if (loadError) {
    return (
      <Section>
        <NoteStrip>We couldn&rsquo;t load the air conditioning units. {loadError} This page tries again every 30 seconds.</NoteStrip>
      </Section>
    )
  }

  if (devices === null) {
    return <Section><Loading label="Loading the air conditioning units" /></Section>
  }

  if (devices.length === 0) {
    return (
      <Section>
        <EmptyState
          icon={<Snowflake className="h-6 w-6" />}
          title="No AC units are set up for you at this location yet"
          description="A master adds devices under Settings → Integrations → Climate devices and ticks the ones you should be able to control on your staff record."
        />
      </Section>
    )
  }

  // STUDIO-AC-GROUPS.1 — bucket devices by `device_group` so the
  // panel renders one section per group with the group name as a
  // sub-heading. Master sets the group on each device from the AC
  // Devices settings tab. NULL group → 'Other' bucket at the
  // bottom. The API already orders devices by group then label, so
  // we just walk the list in order and split on group boundaries.
  const groups = groupDevices(devices)

  return (
    <Section count={devices.length}>
      <div className="space-y-6">
        {groups.map(({ name, devices: groupDevices }) => (
          <div key={name}>
            <h3 className="mb-1 text-sm font-medium text-un1t-subtle">{name}</h3>
            <ul className="divide-y divide-un1t-border border-y border-un1t-border">
              {groupDevices.map((d) => (
                <DeviceRow key={d.id} device={d} zone={zone} />
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Section>
  )
}

function groupDevices(devices) {
  const map = new Map()
  for (const d of devices) {
    const key = d.device_group || 'Other'
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(d)
  }
  // Sort: named groups first (alphabetical), 'Other' last.
  return [...map.entries()]
    .sort(([a], [b]) => {
      if (a === 'Other') return 1
      if (b === 'Other') return -1
      return a.localeCompare(b)
    })
    .map(([name, ds]) => ({ name, devices: ds }))
}

// ============================================================
// DeviceRow — one row per AC unit
// ============================================================

function DeviceRow({ device, zone }) {
  const viewerZone = useViewerZone()
  const [state, setState] = useState(null)        // live vendor state + active_session
  const [stateError, setStateError] = useState(null)
  const [busy, setBusy] = useState(null)          // 'on' | 'off' | 'extend'
  const [actionError, setActionError] = useState(null)
  const [actionInfo, setActionInfo] = useState(null)
  const [tick, setTick] = useState(0)
  const [ask, askDialog] = useAsk()

  async function load() {
    try {
      const r = await fetch(`/api/studio-management/ac/devices/${device.id}`, { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setStateError(j.error || `Failed (${r.status})`)
        return
      }
      setStateError(null)
      setState(j.data)
    } catch (e) {
      setStateError(e.message || 'Network error')
    }
  }

  useVisiblePoll(load, [device.id])

  // Local 1s ticker for the visible countdown. Either source —
  // app-session auto_off_at or the cron-set expected_off_at on the
  // external_start row — drives the same minute display.
  useEffect(() => {
    if (!state?.active_session?.auto_off_at && !state?.external_start?.expected_off_at) return
    const i = setInterval(() => setTick((t) => t + 1), 1000)
    return () => clearInterval(i)
  }, [state?.active_session?.auto_off_at, state?.external_start?.expected_off_at])

  async function call(path, action) {
    setBusy(action); setActionError(null); setActionInfo(null)
    try {
      const r = await fetch(`/api/studio-management/ac/devices/${device.id}/${path}`, { method: 'POST' })
      const j = await r.json()
      if (r.status === 409 && j.code === 'already_running') {
        setActionInfo(j.error)
        await load()
        return
      }
      if (!r.ok || j.success === false) throw new Error(j.error || `${action} failed (${r.status})`)
      await load()
    } catch (e) {
      setActionError(e.message || `${action} failed`)
    } finally {
      setBusy(null)
    }
  }

  // STUDIO-AC-EXTERNAL.1 — reconcile live vendor state with the
  // session row. If the AC is physically on (via wall panel or a
  // Sensibo / LG schedule) but there's no app-created session, we
  // treat that as control_source='external' and render a running
  // card. Turn-off still works in that case — the vendor accepts
  // the power-off regardless of how the unit was started.
  //
  // STUDIO-AC-EXTERNAL-RULE.1 — when an external_start row is
  // present, we have an expected_off_at from the cron and can
  // render the same countdown UI used for app-started sessions.
  const session = state?.active_session
  const vendorOn = state?.state?.on === true
  const externalStart = state?.external_start
  const controlSource = session ? 'app' : (vendorOn ? 'external' : null)
  const isOn = !!controlSource
  let minsLeft = null
  if (session?.auto_off_at) {
    const ms = new Date(session.auto_off_at).getTime() - Date.now()
    minsLeft = Math.max(0, Math.ceil(ms / 60_000))
  } else if (externalStart?.expected_off_at && controlSource === 'external') {
    const ms = new Date(externalStart.expected_off_at).getTime() - Date.now()
    minsLeft = Math.max(0, Math.ceil(ms / 60_000))
  }
  void tick

  const providerLabel = device.provider === 'thinq' ? 'LG ThinQ' : 'Sensibo'
  const presetLabel =
    `${device.default_mode || 'cool'} · ${device.default_temp_c ?? 22}°C` +
    ` · fan ${device.default_fan || 'auto'} · ${device.session_minutes || 30} min`

  // A unit we have no reading for is "Not known", never "Off".
  const reading = state?.state
  const status = isOn ? { tone: 'mint', word: 'On' }
    : stateError ? { tone: 'apricot', word: 'Not known' }
      : state === null ? { tone: 'neutral', word: 'Checking' }
        : reading?.on === false ? { tone: 'neutral', word: 'Off' }
          : { tone: 'apricot', word: 'Not known' }
  const asOf = asOfLabel(state?.state_as_of, zone, viewerZone)

  async function turnOff() {
    if (!(await ask({ title: `Turn ${device.label} off now?`, confirmLabel: 'Turn it off', danger: true }))) return
    call('turn-off', 'off')
  }

  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-0 flex-[1_1_260px] space-y-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="min-w-0 break-words text-base font-semibold text-un1t-text">{device.label}</span>
            <Tag tone={status.tone}>{status.word}</Tag>
            {isOn && minsLeft != null && (
              <span className="text-sm font-semibold tabular-nums text-un1t-text">{minsLeft} min until auto-off</span>
            )}
          </div>
          {isOn && reading && (
            <p className="text-sm text-un1t-text">
              {reading.on ? 'On' : 'Off'}
              {reading.mode ? ` · ${reading.mode}` : ''}
              {reading.target_temp_c != null ? ` · ${reading.target_temp_c}°C` : ''}
              {reading.fan ? ` · fan ${reading.fan}` : ''}
              {/* Not "Live" — this is the last observed reading, not a
                  fresh vendor call. Saying when it was taken is the
                  difference between "the AC is off" and "the AC was
                  off five minutes ago". */}
              {asOf ? ` · as of ${asOf}` : ''}
            </p>
          )}
          <p className="text-sm text-un1t-subtle">{providerLabel}. {isOn ? 'Usual setting' : 'Turns on at'} {presetLabel}</p>
          {controlSource === 'app' && session?.profiles?.full_name && (
            <p className="text-sm text-un1t-subtle">
              Started by {session.profiles.full_name} · {timeAgo(session.started_at)}
            </p>
          )}
        </div>
        <div className="flex gap-2 max-md:w-full max-md:[&>button]:h-12 max-md:[&>button]:flex-1">
          {!isOn ? (
            <Button
              className="md:min-w-[120px]"
              onClick={() => call('turn-on', 'on')}
              loading={busy === 'on'}
              icon={Snowflake}
            >
              {busy === 'on' ? 'Turning on' : 'Turn on'}
            </Button>
          ) : (
            <>
              {/* Extend only makes sense when there's an app-started
                  session whose auto_off_at we can push forward. */}
              {controlSource === 'app' && (
                <Button
                  variant="secondary"
                  onClick={() => call('extend', 'extend')}
                  loading={busy === 'extend'}
                  icon={Plus}
                  aria-label={`+${device.session_minutes || 30} min`}
                >
                  {device.session_minutes || 30} min
                </Button>
              )}
              <Button
                variant="danger"
                onClick={turnOff}
                loading={busy === 'off'}
                icon={Power}
              >
                Turn off
              </Button>
            </>
          )}
        </div>
      </div>

      {stateError && (
        <NoteStrip tone="apricot" className="mt-3">
          Couldn&rsquo;t reach the AC vendor just now ({stateError}). {isOn ? 'This is the last reading we have.' : "Buttons still work, so try them."}
        </NoteStrip>
      )}
      {controlSource === 'external' && (
        <NoteStrip tone="apricot" className="mt-3">
          Turned on at the wall panel or by a vendor schedule.{' '}
          {minsLeft == null && 'No auto-off timer, so turn it off here when you’re done.'}
        </NoteStrip>
      )}
      {actionError && <NoteStrip className="mt-3">{actionError}</NoteStrip>}
      {actionInfo && <NoteStrip tone="apricot" className="mt-3">{actionInfo}</NoteStrip>}
      {askDialog}
    </li>
  )
}

function Section({ count, children }) {
  return (
    <section>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold text-un1t-text green:text-lg green:font-bold">Air conditioning</h2>
        {count > 0 && <span className="text-sm text-un1t-subtle">{count} unit{count === 1 ? '' : 's'}</span>}
      </div>
      {children}
    </section>
  )
}

function timeAgo(iso) {
  const ms = Date.now() - new Date(iso).getTime()
  if (ms < 60_000) return 'just now'
  const min = Math.floor(ms / 60_000)
  if (min < 60) return `${min} min ago`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}
