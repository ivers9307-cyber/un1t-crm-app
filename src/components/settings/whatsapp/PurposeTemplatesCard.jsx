'use client'

// WAORGNUMBER.2 (R5) — "Templates used for automatic messages". One picker per
// fixed-purpose WhatsApp message (class booking confirmation, consultation
// confirmation, event waitlist offer, ad-lead welcome), listing THIS studio's
// APPROVED templates of a category the message may use. A pick is saved at once
// (PUT /api/locations/[id]/whatsapp/purpose-templates); "Default" clears it, so
// the sender goes back to its old template name at the studio. A studio with no
// pick and no template of the default name sends nothing for that message.
//
//   GET  /api/locations/[id]/whatsapp/purpose-templates   { selected, can_edit }
//   GET  /api/whatsapp/templates?location_id=…            the studio's templates
//
// Nothing is shown over a read that failed (CHANNELREAD.1): a picker that
// claimed "Default" while the real pick is unknown would invite a wrong save.

import { useEffect, useState } from 'react'
import { Loading } from '@/components/ui'
import { PURPOSES, PURPOSE_KEYS, PURPOSE_LABELS } from '@/lib/whatsapp-purpose-templates'
import { ErrorNote, FULL, Group, HINT, noAnswer, SavedNote } from '../integrations/parts'

export default function PurposeTemplatesCard({ locationId, canEdit: canEditProp = true }) {
  const [state, setState] = useState('loading') // loading | ready | failed
  const [templates, setTemplates] = useState([])
  const [selected, setSelected] = useState({})
  const [canEdit, setCanEdit] = useState(false)
  const [busy, setBusy] = useState(null)
  const [savedPurpose, setSavedPurpose] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      setState('loading')
      try {
        const [pickRes, tplRes] = await Promise.all([
          fetch(`/api/locations/${locationId}/whatsapp/purpose-templates`),
          fetch(`/api/whatsapp/templates?location_id=${encodeURIComponent(locationId)}`),
        ])
        const pick = await pickRes.json()
        const tpl = await tplRes.json()
        if (cancelled) return
        if (!pickRes.ok || !pick.success || !pick.data?.selected || !tplRes.ok || !tpl.success || !Array.isArray(tpl.templates)) {
          setState('failed')
          return
        }
        setSelected(pick.data.selected)
        setCanEdit(pick.data.can_edit === true)
        setTemplates(tpl.templates)
        setState('ready')
      } catch {
        if (!cancelled) setState('failed')
      }
    }
    load()
    return () => { cancelled = true }
  }, [locationId])

  async function choose(purpose, value) {
    setBusy(purpose); setError(null); setSavedPurpose(null)
    try {
      const res = await fetch(`/api/locations/${locationId}/whatsapp/purpose-templates`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purpose, templateId: value || null }),
      }).catch(noAnswer('No answer came back, so it is not known whether that choice was saved. Reload the page to check.'))
      const j = await res.json()
      if (!res.ok || !j.success || !j.data?.selected) throw new Error(j.error || 'Could not save that choice')
      setSelected(j.data.selected)
      setSavedPurpose(purpose)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(null)
    }
  }

  const editable = canEdit && canEditProp

  return (
    <Group title="Templates used for automatic messages" hint={(
        <>
          Pick which of this studio&apos;s approved templates each automatic message uses. With
          &quot;Default&quot; the message uses the template with its usual name at this studio, and if
          there isn&apos;t one it isn&apos;t sent.
        </>
      )}>

      {state === 'loading' && (
        <Loading inline />
      )}
      {state === 'failed' && (
        <ErrorNote>Could not load these settings just now. Reload the page to try again.</ErrorNote>
      )}

      {state === 'ready' && PURPOSE_KEYS.map((purpose) => {
        const def = PURPOSES[purpose]
        const copy = PURPOSE_LABELS[purpose]
        const choices = templates.filter((t) => t.status === 'APPROVED' && def.categories.includes(String(t.category || '').toUpperCase()))
        const current = selected[purpose] || ''
        const stale = current && !choices.some((t) => t.id === current)
        const hasDefault = templates.some((t) => t.name === def.fallbackName && t.status === 'APPROVED')
        const selectId = `wa-purpose-${purpose}`
        return (
          <div key={purpose} className="space-y-1">
            <label htmlFor={selectId} className="block text-sm font-medium text-un1t-text">{copy.label}</label>
            <div className="flex flex-wrap items-center gap-2">
              <select
                id={selectId}
                disabled={!editable || busy === purpose}
                className={`${FULL} min-w-0 flex-[1_1_220px]`}
                value={current}
                onChange={(e) => choose(purpose, e.target.value)}
              >
                <option value="">
                  {hasDefault ? `Default (${def.fallbackName})` : `Default (no “${def.fallbackName}” template here: not sent)`}
                </option>
                {stale && <option value={current}>Chosen template (not approved any more)</option>}
                {choices.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}{t.language ? ` (${t.language})` : ''}</option>
                ))}
              </select>
              {busy === purpose && <span role="status" className={HINT}>Saving…</span>}
              {savedPurpose === purpose && <SavedNote />}
            </div>
            <div className={HINT}>{copy.hint}</div>
          </div>
        )
      })}

      <ErrorNote>{error}</ErrorNote>
      {state === 'ready' && !editable && (
        <p className={HINT}>An owner or manager can change these.</p>
      )}
    </Group>
  )
}
