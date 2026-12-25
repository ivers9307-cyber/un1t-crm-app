'use client'

// SCREENMODE.11 — the Android TV screens on /admin/fleet.
//
// Like the Pi list beside it, this draws what the server decided. page.js
// resolves `canOverride` (fleet_restart at the box's studio) and `isMaster`
// from the session, so no button renders that the API would refuse — the
// override route 404s anything the caller may not touch, and registration is
// master-only.
//
// "Should show" is `expectedMode` from expectedModesFor (src/lib/screen-plan.js):
// null means the studio's screen_mode automation is absent or disabled, or its
// reads failed, so there is no expectation to compare against; a device that an
// enabled studio's config does not list answers 'marketing'. A mismatch is only
// ever flagged when both sides are known.

import { useState } from 'react'
import { Button, EmptyState, Field, Tag } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import RecordTable from '@/components/requests/RecordTable'
import { timeAgo, timeUntil } from './time-ago'

const MODE_CHIP = {
  class_app: { label: 'Class app', tone: 'plum' },
  marketing: { label: 'Marketing', tone: 'neutral' },
}
const UNKNOWN_CHIP = { label: 'Unknown', tone: 'apricot' }

const NO_DISPLAY = 'No display (box shows its own idle screen)'

function ModeChip({ mode }) {
  const chip = MODE_CHIP[mode] || UNKNOWN_CHIP
  return <Tag tone={chip.tone}>{chip.label}</Tag>
}

function ExpectedChip({ mode }) {
  if (mode === null || mode === undefined) {
    return (
      <span title="Class screens automation is off at this studio" className="text-un1t-subtle">—</span>
    )
  }
  return <ModeChip mode={mode} />
}

async function errorText(res) {
  try {
    const json = await res.json()
    if (json?.error) return String(json.error)
  } catch {
    // Not JSON (a proxy error page); fall through to the generic line.
  }
  return 'Could not complete that'
}

export default function ScreensSection({
  screens,
  locations,
  displays,
  isMaster,
  onChanged,
  onIssueToken,
  busy,
}) {
  const [pending, setPending] = useState(null)
  const [rowError, setRowError] = useState(null)

  const [deviceName, setDeviceName] = useState('')
  const [label, setLabel] = useState('')
  const [locationId, setLocationId] = useState('')
  const [displayId, setDisplayId] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState(null)

  async function override(name, body, key) {
    setPending(`${name}:${key}`)
    setRowError(null)
    try {
      const res = await fetch(`/api/admin/fleet/devices/${encodeURIComponent(name)}/screen-override`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        setRowError({ name, text: await errorText(res) })
        return
      }
      onChanged()
    } catch {
      setRowError({ name, text: 'Could not reach the server' })
    } finally {
      setPending(null)
    }
  }

  async function register(e) {
    e.preventDefault()
    const name = deviceName.trim()
    if (!name || !locationId) return
    setSubmitting(true)
    setFormError(null)
    const body = { device_name: name, location_id: locationId, role: 'screen' }
    if (label.trim()) body.label = label.trim()
    if (displayId) body.tv_display_id = displayId
    try {
      const res = await fetch('/api/admin/fleet/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (res.ok) {
        setDeviceName('')
        setLabel('')
        setLocationId('')
        setDisplayId('')
        onChanged()
      } else if (res.status === 409) {
        setFormError('A device with that name already exists.')
      } else {
        setFormError(await errorText(res))
      }
    } catch {
      setFormError('Could not reach the server')
    } finally {
      setSubmitting(false)
    }
  }

  const displaysHere = displays.filter((d) => d.location_id === locationId)

  const columns = [
    {
      key: 'device', header: 'Device', lead: true,
      render: (s) => (
        <>
          <p className="font-semibold">{s.label || s.device_name}</p>
          <p className="break-words text-sm font-normal text-un1t-subtle">
            {s.device_name}
            {s.reportedVersion ? ` · v${s.reportedVersion}` : ''}
          </p>
          {s.reportedMode === 'marketing' && s.expectedMode === 'class_app' && (
            <p className="text-sm font-medium text-tone-apricot-ink">Showing marketing during a class</p>
          )}
        </>
      ),
    },
    { key: 'where', header: 'Where it hangs', render: (s) => s.location || null },
    { key: 'display', header: 'Display', render: (s) => s.displayLabel || null },
    { key: 'seen', header: 'Last seen', render: (s) => timeAgo(s.lastHeartbeatAt) || 'Never' },
    { key: 'showing', header: 'Showing', render: (s) => <ModeChip mode={s.reportedMode} /> },
    {
      key: 'expected', header: 'Should show',
      render: (s) => {
        const ends = s.override ? timeUntil(s.override.until) : null
        return (
          <>
            <ExpectedChip mode={s.expectedMode} />
            {s.override && (
              <p className="mt-1 text-sm text-un1t-subtle" title={s.override.until}>
                Override: {(MODE_CHIP[s.override.mode] || UNKNOWN_CHIP).label}
                {ends ? `, ends in ${ends}` : ''}
              </p>
            )}
          </>
        )
      },
    },
    {
      key: 'controls', header: 'Controls', bare: true,
      render: (s) => (
        <>
          <div className="flex flex-wrap gap-2 max-md:[&>button]:h-11">
            {s.canOverride && (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={pending === `${s.device_name}:class_app`}
                  onClick={() => override(s.device_name, { mode: 'class_app', minutes: 60 }, 'class_app')}
                >
                  Show class app for 1 h
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={pending === `${s.device_name}:marketing`}
                  onClick={() => override(s.device_name, { mode: 'marketing', minutes: 60 }, 'marketing')}
                >
                  Show marketing for 1 h
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  loading={pending === `${s.device_name}:clear`}
                  onClick={() => override(s.device_name, { clear: true }, 'clear')}
                >
                  Back to schedule
                </Button>
              </>
            )}
            {isMaster && onIssueToken && (
              <Button
                size="sm"
                variant="ghost"
                loading={busy === `${s.device_name}:token`}
                onClick={() => onIssueToken(s.device_name)}
              >
                {s.hasToken ? 'Rotate agent token' : 'Issue agent token'}
              </Button>
            )}
          </div>
          {rowError?.name === s.device_name && (
            <p className="mt-1 text-sm text-tone-rose-ink" role="alert">{rowError.text}</p>
          )}
        </>
      ),
    },
  ]

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-base font-semibold text-un1t-text green:text-lg green:font-bold">Screens</h2>
        <p className="mt-1 max-w-prose text-sm text-un1t-subtle">
          The Android TV boxes. Each one asks the CRM what to show: the class
          app during a class, marketing otherwise.
        </p>
      </div>

      {screens.length === 0 ? (
        <EmptyState title="No screens registered" description="Register the first box below." />
      ) : (
        <RecordTable columns={columns} rows={screens} rowKey={(s) => s.device_name} />
      )}

      {isMaster && (
        <form onSubmit={register}>
          <FormSection title="Register a screen">
            <div className="grid gap-4 md:grid-cols-2">
              <Field id="screen-device-name" label="Device name" hint="e.g. hatch-screen1">
                {(props) => (
                  <input
                    {...props}
                    className={`${INPUT} w-full`}
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                    autoComplete="off"
                  />
                )}
              </Field>
              <Field id="screen-label" label="Label" hint="Where it hangs">
                {(props) => (
                  <input
                    {...props}
                    className={`${INPUT} w-full`}
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    autoComplete="off"
                  />
                )}
              </Field>
              <Field id="screen-location" label="Location">
                {(props) => (
                  <select
                    {...props}
                    className={`${INPUT} w-full`}
                    value={locationId}
                    onChange={(e) => { setLocationId(e.target.value); setDisplayId('') }}
                  >
                    <option value="">Choose a location</option>
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                )}
              </Field>
              <Field id="screen-display" label="Display">
                {(props) => (
                  <select
                    {...props}
                    className={`${INPUT} w-full`}
                    value={displayId}
                    onChange={(e) => setDisplayId(e.target.value)}
                  >
                    <option value="">{NO_DISPLAY}</option>
                    {displaysHere.map((d) => (
                      <option key={d.id} value={d.id}>{d.label}</option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
            {formError && <NoteStrip>{formError}</NoteStrip>}
            <Button type="submit" className="max-md:h-11" loading={submitting}>Register screen</Button>
          </FormSection>
        </form>
      )}
    </section>
  )
}
