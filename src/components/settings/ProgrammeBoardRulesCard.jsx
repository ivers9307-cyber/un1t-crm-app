'use client'

// PIPE3.8 — the Programmes pipeline board's entry rules (Settings → Locations
// → <name> → Trials and leads): which landing-page lead sources
// and which Glofox trial plan names put a lead on the Programmes board instead
// of the Acquisition board. Renders nothing at a studio without that board.
// Reads + writes via /api/locations/[id]/pipeline-programmes.

import { useState } from 'react'
import { Field } from '@/components/ui'
import { FULL } from '../staff-form/parts'
import { Problem, SaveRow, SettingSection } from '../location-settings/parts'
import { sendSave, useSavedFlash, useStored } from '../location-settings/save'

const toText = (list) => (Array.isArray(list) ? list.join('\n') : '')
const toList = (text) => [...new Set(String(text || '').split(/[\n,]/).map((s) => s.trim().toLowerCase()).filter(Boolean))]

export default function ProgrammeBoardRulesCard({ locationId }) {
  const [hasBoard, setHasBoard] = useState(false)
  const [canEdit, setCanEdit] = useState(false)
  const [sources, setSources] = useState('')
  const [plans, setPlans] = useState('')
  const [saved, setSaved] = useState({ sources: '', plans: '' })
  const [saving, setSaving] = useState(false)
  const [savedFlash, flashSaved] = useSavedFlash()
  const [error, setError] = useState(null)

  function apply(d) {
    const s = toText(d.lead_sources)
    const p = toText(d.glofox_plan_patterns)
    setSources(s); setPlans(p); setSaved({ sources: s, plans: p })
  }
  const [state, reload, reason] = useStored(`/api/locations/${locationId}/pipeline-programmes`, (d) => {
    apply(d)
    setHasBoard(Boolean(d.has_board))
    setCanEdit(Boolean(d.can_edit))
  })

  const dirty = sources !== saved.sources || plans !== saved.plans
  const tooMany = toList(sources).length > 20 || toList(plans).length > 20

  async function save() {
    if (tooMany) return
    setSaving(true); setError(null)
    const { data, error: problem } = await sendSave(
      `/api/locations/${locationId}/pipeline-programmes`,
      { lead_sources: toList(sources), glofox_plan_patterns: toList(plans) },
    )
    setSaving(false)
    if (problem) { setError(problem); return }
    apply(data)
    flashSaved()
  }

  if (state === 'ready' && !hasBoard) return null

  return (
    <SettingSection
      title="Programmes board"
      hint={<>Leads from these landing-page sources, or whose Glofox profile carries one of these trial plans, are placed on the Programmes board instead of the Acquisition board. Add the /postnatal page&apos;s lead source here when it goes live. One entry per line.</>}
      state={state} what="the Programmes board rules" onRetry={reload} reason={reason}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="programme-sources" label="Lead sources">
          {(control) => (
            <textarea
              {...control} rows={4} value={sources} disabled={!canEdit || saving} placeholder="meta_50plus"
              onChange={(e) => setSources(e.target.value)} className={`${FULL} resize-y`}
            />
          )}
        </Field>
        <Field
          id="programme-plans"
          label="Glofox trial plan names"
          hint="A plan name matches as a part of the Glofox plan, so “elites trial” matches “The Elites Trial” and not “Elite Membership”."
        >
          {(control) => (
            <textarea
              {...control} rows={4} value={plans} disabled={!canEdit || saving} placeholder="elites trial"
              onChange={(e) => setPlans(e.target.value)} className={`${FULL} resize-y`}
            />
          )}
        </Field>
      </div>
      {tooMany && <Problem>At most 20 entries in each list.</Problem>}
      <SaveRow canEdit={canEdit} error={error} saving={saving} saved={savedFlash} disabled={!dirty || tooMany} onSave={save} />
    </SettingSection>
  )
}
