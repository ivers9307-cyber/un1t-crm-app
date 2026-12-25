'use client'

// FREQ-CAP.1 — per-location cross-channel marketing frequency cap card.
//
// Small operator card (Settings → Locations → <name> → Messages): an enable toggle + "minimum hours between marketing
// messages" number input (1–168; the server enforces the same zod
// bounds). OFF by default. When enabled, one contact receives at most
// one MARKETING touch — email campaign, WhatsApp blast/drip, or
// sequence email/WhatsApp step — per window; capped sends are DEFERRED
// (they go out once the window clears), and transactional messages
// (booking confirmations, reminders, 1:1 replies, Mia) are never
// affected.
//
// Reads + writes via /api/locations/[id]/comms-frequency-cap.

import { useState } from 'react'
import {
  FREQUENCY_CAP_MIN_HOURS,
  FREQUENCY_CAP_MAX_HOURS,
} from '@/lib/frequency-cap'
import { INPUT } from '../field-classes'
import { MainSwitch, Problem, SaveRow, SettingSection } from '../location-settings/parts'
import { sendSave, useSavedFlash, useStored } from '../location-settings/save'

export default function CommsFrequencyCapCard({ locationId }) {
  const [error, setError] = useState(null)
  const [canEdit, setCanEdit] = useState(false)
  const [enabled, setEnabled] = useState(false)
  const [hours, setHours] = useState(24)
  const [saved, setSaved] = useState({ enabled: false, hours: 24 })
  const [saving, setSaving] = useState(false)
  const [savedFlash, flashSaved] = useSavedFlash()

  function apply(d) {
    setEnabled(d.enabled)
    setHours(d.min_hours_between)
    setSaved({ enabled: d.enabled, hours: d.min_hours_between })
  }
  const [state, reload, reason] = useStored(`/api/locations/${locationId}/comms-frequency-cap`, (d) => {
    apply(d)
    setCanEdit(!!d.can_edit)
  })

  const hoursNum = Number(hours)
  const hoursValid = Number.isInteger(hoursNum)
    && hoursNum >= FREQUENCY_CAP_MIN_HOURS
    && hoursNum <= FREQUENCY_CAP_MAX_HOURS
  const dirty = enabled !== saved.enabled || hoursNum !== saved.hours

  async function save() {
    if (!hoursValid || saving) return
    setSaving(true); setError(null)
    const { data, error: problem } = await sendSave(
      `/api/locations/${locationId}/comms-frequency-cap`, { enabled, min_hours_between: hoursNum },
    )
    setSaving(false)
    if (problem) { setError(problem); return }
    apply(data)
    flashSaved()
  }

  return (
    <SettingSection
      title="Marketing frequency cap"
      hint="When this is on, a contact receives at most one marketing message (email campaign, WhatsApp broadcast or sequence step) in each window. Anything over the cap is held and goes out once the window clears. Booking confirmations, reminders and one to one replies are never affected."
      state={state} what="the marketing frequency cap" onRetry={reload} reason={reason}
    >
      <MainSwitch canEdit={canEdit} label="Use the cap" name="Enable marketing frequency cap" checked={enabled} onChange={setEnabled} />
      <div className="space-y-2 border-t border-un1t-border pt-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          <label htmlFor="freq-cap-hours" className={`font-medium ${enabled ? 'text-un1t-text' : 'text-un1t-subtle'}`}>
            Minimum hours between marketing messages
          </label>
          <input
            id="freq-cap-hours"
            type="number"
            min={FREQUENCY_CAP_MIN_HOURS}
            max={FREQUENCY_CAP_MAX_HOURS}
            step={1}
            value={hours}
            disabled={!canEdit}
            onChange={(e) => setHours(e.target.value === '' ? '' : Number(e.target.value))}
            className={`${INPUT} w-24`}
          />
          <span className="text-un1t-subtle">{FREQUENCY_CAP_MIN_HOURS} to {FREQUENCY_CAP_MAX_HOURS}</span>
        </div>
        {!hoursValid && <Problem>Hours must be a whole number between {FREQUENCY_CAP_MIN_HOURS} and {FREQUENCY_CAP_MAX_HOURS}.</Problem>}
      </div>
      <SaveRow canEdit={canEdit} error={error} saving={saving} saved={savedFlash} disabled={!dirty || !hoursValid} onSave={save} />
    </SettingSection>
  )
}
