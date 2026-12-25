'use client'

// LIEU.1 — per-studio payroll rule card (Settings → Locations → <name> →
// Attendance and pay): the Sunday time-in-lieu
// multiplier. A Sunday worked by an FTE employee banks shift hours × this
// figure as time in lieu (default 4/3, "time and a third"); a public holiday
// banks base time. Reads + writes via /api/locations/[id]/payroll.

import { useState } from 'react'
import { Field } from '@/components/ui'
import { INPUT } from '../field-classes'
import { SaveRow, SettingSection } from '../location-settings/parts'
import { sendSave, useSavedFlash, useStored } from '../location-settings/save'

export default function PayrollLieuCard({ locationId }) {
  const [error, setError] = useState(null)
  const [canEdit, setCanEdit] = useState(false)
  const [value, setValue] = useState('')
  const [saved, setSaved] = useState('')
  const [defaultValue, setDefaultValue] = useState(1.3333)
  const [bounds, setBounds] = useState({ min: 1, max: 3 })
  const [saving, setSaving] = useState(false)
  const [savedFlash, flashSaved] = useSavedFlash()

  function apply(d) {
    const v = d.is_default ? '' : String(d.sunday_multiplier)
    setValue(v)
    setSaved(v)
  }
  const [state, reload, reason] = useStored(`/api/locations/${locationId}/payroll`, (d) => {
    apply(d)
    setDefaultValue(d.default_sunday_multiplier)
    setBounds({ min: d.min, max: d.max })
    setCanEdit(Boolean(d.can_edit))
  })

  const dirty = value !== saved
  const parsed = value === '' ? null : Number(value)
  const invalid = value !== '' && (!Number.isFinite(parsed) || parsed < bounds.min || parsed > bounds.max)

  async function save() {
    if (invalid) return
    setSaving(true)
    setError(null)
    const { data, error: problem } = await sendSave(`/api/locations/${locationId}/payroll`, { sunday_multiplier: parsed })
    setSaving(false)
    if (problem) { setError(problem); return }
    apply(data)
    flashSaved()
  }

  return (
    <SettingSection
      title="Sunday and public holiday lieu time"
      hint="A full-time employee who works a Sunday banks their shift hours times this figure as time in lieu (Organisation of Working Time Act s.14). A public holiday worked banks base time (s.21). Credits are added nightly and show under each person's allowance. Contractors earn none."
      state={state} what="the payroll rule" onRetry={reload} reason={reason}
    >
      <Field
        id="sunday-multiplier"
        label="Sunday multiplier"
        hint={`Blank is the default (${defaultValue}, time and a third). Allowed ${bounds.min} to ${bounds.max}.`}
        error={invalid ? `Enter a number from ${bounds.min} to ${bounds.max}, or leave it blank for the default.` : undefined}
      >
        {(control) => (
          <input
            {...control}
            type="number"
            step="0.01"
            min={bounds.min}
            max={bounds.max}
            value={value}
            disabled={!canEdit || saving}
            placeholder={String(defaultValue)}
            onChange={(e) => setValue(e.target.value)}
            className={`${INPUT} block w-32`}
          />
        )}
      </Field>
      <SaveRow canEdit={canEdit} error={error} saving={saving} saved={savedFlash} disabled={!dirty || invalid} onSave={save} />
    </SettingSection>
  )
}
