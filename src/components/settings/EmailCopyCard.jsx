'use client'

// K7 — per-location email copy card.
//
// Settings -> Locations -> <name> -> Messages, alongside send quiet hours.
// Two strings a RECIPIENT reads, backed by company_settings (mig 530):
//   • the "view in browser" link at the top of every broadcast (WEBVIEW.1),
//   • the note at the foot of the hosted web copy explaining why there is no
//     personal unsubscribe link on it.
//
// They were hard-coded constants, against the standing rule that
// customer-facing copy is operator-editable with a default fallback. Clearing
// a box restores the default rather than shipping an empty label.
//
// Reads + writes via /api/locations/[id]/email-copy.

import { useState } from 'react'
import { Button, Field } from '@/components/ui'
import { FULL, ON_CARD } from '../staff-form/parts'
import { SaveRow, SettingSection } from '../location-settings/parts'
import { sendSave, useSavedFlash, useStored } from '../location-settings/save'

const LABEL_MAX = 120
const NOTE_MAX = 400

export default function EmailCopyCard({ locationId }) {
  const [error, setError] = useState(null)
  const [canEdit, setCanEdit] = useState(false)
  const [label, setLabel] = useState('')
  const [note, setNote] = useState('')
  const [defaults, setDefaults] = useState({ label: '', note: '' })
  const [saved, setSaved] = useState(null)
  const [saving, setSaving] = useState(false)
  const [savedFlash, flashSaved] = useSavedFlash()

  function apply(d) {
    setLabel(d.view_in_browser_label)
    setNote(d.hosted_copy_note)
    setSaved({ label: d.view_in_browser_label, note: d.hosted_copy_note })
  }
  const [state, reload, reason] = useStored(`/api/locations/${locationId}/email-copy`, (d) => {
    apply(d)
    setDefaults({ label: d.default_view_in_browser_label, note: d.default_hosted_copy_note })
    setCanEdit(!!d.can_edit)
  })

  const dirty = !saved || label !== saved.label || note !== saved.note
  const tooLong = label.trim().length > LABEL_MAX || note.trim().length > NOTE_MAX
  const isDefault = label.trim() === defaults.label && note.trim() === defaults.note

  async function save() {
    if (saving || tooLong) return
    setSaving(true); setError(null)
    const { data, error: problem } = await sendSave(
      `/api/locations/${locationId}/email-copy`, { view_in_browser_label: label, hosted_copy_note: note },
    )
    setSaving(false)
    if (problem) { setError(problem); return }
    apply(data)
    flashSaved()
  }

  return (
    <SettingSection
      title="Email copy"
      hint="Wording your recipients read on every broadcast. Leave a box empty to go back to the default."
      state={state} what="the email copy" onRetry={reload} reason={reason}
    >
      <Field
        id="view-in-browser-label"
        label={<>&ldquo;View in browser&rdquo; link</>}
        hint="Sits at the top of every broadcast. Gmail cuts off a long email, and this is how a recipient reads the rest of it."
      >
        {(control) => (
          <input
            {...control} type="text" value={label} maxLength={LABEL_MAX} disabled={!canEdit}
            onChange={(e) => setLabel(e.target.value)} placeholder={defaults.label} className={FULL}
          />
        )}
      </Field>
      <Field
        id="hosted-copy-note"
        label="Note on the web copy"
        hint="Shown at the foot of the web copy, which carries no personal unsubscribe link because the page can be forwarded to anyone."
      >
        {(control) => (
          <textarea
            {...control} rows={3} value={note} maxLength={NOTE_MAX} disabled={!canEdit}
            onChange={(e) => setNote(e.target.value)} placeholder={defaults.note} className={`${FULL} resize-y`}
          />
        )}
      </Field>
      <SaveRow canEdit={canEdit} error={error} saving={saving} saved={savedFlash} disabled={!dirty || tooLong} onSave={save}>
        {canEdit && (
          <Button type="button" variant="secondary" className={ON_CARD} disabled={isDefault} onClick={() => { setLabel(defaults.label); setNote(defaults.note) }}>
            Reset to default
          </Button>
        )}
      </SaveRow>
    </SettingSection>
  )
}
