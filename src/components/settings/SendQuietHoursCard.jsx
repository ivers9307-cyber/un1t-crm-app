'use client'

// GAPS-P4 — per-location send-time quiet hours card.
//
// Settings -> Locations -> <name> -> Messages, alongside the marketing
// frequency cap. Two hour pickers and an on/off switch, backed by
// company_settings.send_quiet_hours_* (mig 514). The window is what the
// composers warn against — a manual send is never blocked or moved. SEQ-QUIET.1
// added one reader that DEFERS rather than warns: a sequence with no
// send_window of its own (src/lib/sequences/scheduler.js), where there is no
// operator watching a cron tick to read a warning.
//
// Deliberately operator-editable rather than a constant in the source: the
// hours a studio considers antisocial are a business decision, and a second
// location (or a second timezone) would need its own answer.
//
// Reads + writes via /api/locations/[id]/send-quiet-hours.

import { useState } from 'react'
import { DEFAULT_SEND_QUIET_HOURS } from '@/lib/send-quiet-hours'
import { DEFAULT_TZ } from '@shared/zoned-time'
import { INPUT } from '../field-classes'
import { MainSwitch, Problem, SaveRow, SettingSection } from '../location-settings/parts'
import { sendSave, useSavedFlash, useStored } from '../location-settings/save'

const HOURS = Array.from({ length: 24 }, (_, h) => h)
const hhmm = (h) => `${String(h).padStart(2, '0')}:00`

export default function SendQuietHoursCard({ locationId }) {
  const [error, setError] = useState(null)
  const [canEdit, setCanEdit] = useState(false)
  const [enabled, setEnabled] = useState(DEFAULT_SEND_QUIET_HOURS.enabled)
  const [startHour, setStartHour] = useState(DEFAULT_SEND_QUIET_HOURS.startHour)
  const [endHour, setEndHour] = useState(DEFAULT_SEND_QUIET_HOURS.endHour)
  const [saved, setSaved] = useState(null)
  const [saving, setSaving] = useState(false)
  const [savedFlash, flashSaved] = useSavedFlash()
  // TZ.4 — the hours are this location's wall clock; the GET says which zone.
  const [timezone, setTimezone] = useState(DEFAULT_TZ)

  function apply(d) {
    setEnabled(d.enabled)
    setStartHour(d.start_hour)
    setEndHour(d.end_hour)
    setSaved({ enabled: d.enabled, startHour: d.start_hour, endHour: d.end_hour })
  }
  const [state, reload, reason] = useStored(`/api/locations/${locationId}/send-quiet-hours`, (d) => {
    apply(d)
    setCanEdit(!!d.can_edit)
    if (d.timezone) setTimezone(d.timezone)
  })

  // start === end cannot be expressed: it is neither a zero-length nor a
  // 24-hour window. The DB CHECK rejects it too.
  const rangeValid = startHour !== endHour
  const dirty = !saved
    || enabled !== saved.enabled || startHour !== saved.startHour || endHour !== saved.endHour

  async function save() {
    if (!rangeValid || saving) return
    setSaving(true); setError(null)
    const { data, error: problem } = await sendSave(
      `/api/locations/${locationId}/send-quiet-hours`, { enabled, start_hour: startHour, end_hour: endHour },
    )
    setSaving(false)
    if (problem) { setError(problem); return }
    apply(data)
    flashSaved()
  }

  const labelClass = `text-sm font-medium ${enabled ? 'text-un1t-text' : 'text-un1t-subtle'}`

  return (
    <SettingSection
      title="Send quiet hours"
      hint={`When a campaign or broadcast would land inside this window, the composer says so and offers the next slot outside it. Nothing you send by hand is blocked or moved. Automated sequence steps are different: a sequence with no send window of its own waits until the window ends.${state === 'ready' ? ` Times are ${timezone.replace(/_/g, ' ')}.` : ''}`}
      state={state} what="the send quiet hours" onRetry={reload} reason={reason}
    >
      <MainSwitch canEdit={canEdit} label="Use quiet hours" name="Enable send quiet hours" checked={enabled} onChange={setEnabled} />
      <div className="space-y-2 border-t border-un1t-border pt-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <label htmlFor="quiet-start" className={labelClass}>Quiet from</label>
          <select id="quiet-start" value={startHour} disabled={!canEdit} onChange={(e) => setStartHour(Number(e.target.value))} className={INPUT}>
            {HOURS.map(h => <option key={h} value={h}>{hhmm(h)}</option>)}
          </select>
          <label htmlFor="quiet-end" className={labelClass}>until</label>
          <select id="quiet-end" value={endHour} disabled={!canEdit} onChange={(e) => setEndHour(Number(e.target.value))} className={INPUT}>
            {HOURS.map(h => <option key={h} value={h}>{hhmm(h)}</option>)}
          </select>
          <span className="text-sm text-un1t-subtle">
            Default {hhmm(DEFAULT_SEND_QUIET_HOURS.startHour)} to {hhmm(DEFAULT_SEND_QUIET_HOURS.endHour)}
            {startHour > endHour ? ', crosses midnight' : ''}
          </span>
        </div>
        {!rangeValid && <Problem>Pick two different hours. To turn the warning off, use the switch.</Problem>}
      </div>
      <SaveRow canEdit={canEdit} error={error} saving={saving} saved={savedFlash} disabled={!dirty || !rangeValid} onSave={save} />
    </SettingSection>
  )
}
