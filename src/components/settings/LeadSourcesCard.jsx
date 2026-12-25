'use client'

// WAYSIN.5 — the studio's own lead sources (Settings → Locations → <name> →
// Trials and leads, beside ProgrammeBoardRulesCard). The nine defaults and every value
// already on a contact at the studio are offered anyway; this list adds the
// ones the studio wants to pick before any contact carries them. Reads and
// writes /api/locations/[id]/lead-sources (owner or master writes).

import { useState } from 'react'
import { Field } from '@/components/ui'
import { FULL, HINT } from '../staff-form/parts'
import { Problem, SaveRow, SettingSection } from '../location-settings/parts'
import { sendSave, useSavedFlash, useStored } from '../location-settings/save'

const MAX = 50
const PATTERN = /^[a-z0-9][a-z0-9_-]{0,79}$/
const toText = (list) => (Array.isArray(list) ? list.join('\n') : '')
const toList = (text) => [...new Set(String(text || '').split(/[\n,]/).map((s) => s.trim().toLowerCase()).filter(Boolean))]

export default function LeadSourcesCard({ locationId }) {
  const [canEdit, setCanEdit] = useState(false)
  const [text, setText] = useState('')
  const [saved, setSaved] = useState('')
  const [others, setOthers] = useState([])
  const [saving, setSaving] = useState(false)
  const [savedFlash, flashSaved] = useSavedFlash()
  const [error, setError] = useState(null)

  function apply(d) {
    const t = toText(d.studio_sources)
    setText(t); setSaved(t)
  }
  const [state, reload, reason] = useStored(`/api/locations/${encodeURIComponent(locationId)}/lead-sources`, (d) => {
    apply(d)
    setCanEdit(Boolean(d.can_edit))
    setOthers((d.sources || []).filter((s) => s.origin !== 'studio'))
  })

  const list = toList(text)
  const bad = list.filter((v) => !PATTERN.test(v))
  const tooMany = list.length > MAX
  const dirty = text !== saved

  async function save() {
    if (bad.length || tooMany) return
    setSaving(true); setError(null)
    const { data, error: problem } = await sendSave(
      `/api/locations/${encodeURIComponent(locationId)}/lead-sources`, { sources: list },
    )
    setSaving(false)
    if (problem) { setError(problem); return }
    apply(data)
    flashSaved()
  }

  return (
    <SettingSection
      title="Lead sources"
      hint={<>Where this studio&apos;s leads come from. Add your own here (one per line, lower case, letters, digits, _ or -, no spaces) and they appear on the contact form, in audience filters and as a way onto a pipeline board. The standard sources and any source already on a contact are always offered.</>}
      state={state} what="the lead sources" onRetry={reload} reason={reason}
    >
      <Field id="studio-lead-sources" label={<>This studio&apos;s own sources</>}>
        {(control) => (
          <textarea
            {...control} rows={4} value={text} disabled={!canEdit || saving} placeholder="clubhouse_partner"
            onChange={(e) => setText(e.target.value)} className={`${FULL} resize-y`}
          />
        )}
      </Field>
      {others.length > 0 && <p className={`${HINT} break-words`}>Also offered: {others.map((s) => s.value).join(', ')}</p>}
      {bad.length > 0 && <Problem>Not a valid source (use letters, digits, _ or -, no spaces): {bad.join(', ')}</Problem>}
      {tooMany && <Problem>At most {MAX} sources.</Problem>}
      <SaveRow canEdit={canEdit} error={error} saving={saving} saved={savedFlash} disabled={!dirty || bad.length > 0 || tooMany} onSave={save} />
    </SettingSection>
  )
}
