'use client'

// WAORGNUMBER.3 (R6) — "Replies to STOP and START". Since R6 a STOP or START in
// a WhatsApp thread at this studio acts at this studio only, and the reply names
// the studio. Each reply is editable here (customer-comms-editable rule); blank
// = the default shown as the placeholder. {studio} becomes the studio's name.
//
//   GET /api/locations/[id]/whatsapp/consent-copy   { copy, defaults, studio_name, can_edit }
//   PUT /api/locations/[id]/whatsapp/consent-copy   { stop_ack, start_ack }
//
// Nothing is shown over a read that failed (CHANNELREAD.1): empty boxes over an
// unknown saved text would invite a save that wipes it.

import { useEffect, useState } from 'react'
import { Loading } from '@/components/ui'
import { CONSENT_COPY_MAX, STUDIO_PLACEHOLDER } from '@/lib/whatsapp-consent-copy'
import { ErrorNote, FULL, Group, HINT, noAnswer, SavedNote, SaveRow } from '../integrations/parts'

const FIELDS = [
  { key: 'stop_ack', label: 'Reply to STOP', hint: 'Sent when someone replies STOP in a thread at this studio. It stops this studio\'s WhatsApp marketing only.' },
  { key: 'start_ack', label: 'Reply to START', hint: 'Sent when someone replies START here to opt back in to this studio\'s WhatsApp messages.' },
]

export default function ConsentCopyCard({ locationId, canEdit: canEditProp = true }) {
  const [state, setState] = useState('loading') // loading | ready | failed
  const [values, setValues] = useState({ stop_ack: '', start_ack: '' })
  const [defaults, setDefaults] = useState({})
  const [studioName, setStudioName] = useState(null)
  const [canEdit, setCanEdit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState(null)

  const apply = (data) => {
    setValues({ stop_ack: data.copy.stop_ack || '', start_ack: data.copy.start_ack || '' })
    setDefaults(data.defaults || {})
    if (data.studio_name) setStudioName(data.studio_name)
  }

  useEffect(() => {
    let cancelled = false
    async function load() {
      setState('loading')
      try {
        const res = await fetch(`/api/locations/${locationId}/whatsapp/consent-copy`)
        const j = await res.json()
        if (cancelled) return
        if (!res.ok || !j.success || !j.data?.copy) {
          setState('failed')
          return
        }
        apply(j.data)
        setCanEdit(j.data.can_edit === true)
        setState('ready')
      } catch {
        if (!cancelled) setState('failed')
      }
    }
    load()
    return () => { cancelled = true }
  }, [locationId])

  async function save() {
    setBusy(true); setError(null); setSaved(false)
    try {
      const res = await fetch(`/api/locations/${locationId}/whatsapp/consent-copy`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stop_ack: values.stop_ack.trim() || null, start_ack: values.start_ack.trim() || null }),
      }).catch(noAnswer())
      const j = await res.json()
      if (!res.ok || !j.success || !j.data?.copy) throw new Error(j.error || 'Could not save these replies')
      apply(j.data)
      setSaved(true)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const editable = canEdit && canEditProp
  const preview = (key) => (values[key].trim() || defaults[key] || '').split(STUDIO_PLACEHOLDER).join(studioName || 'this studio')

  return (
    <Group title="Replies to STOP and START" hint={(
        <>
          A STOP or START in a WhatsApp chat with this studio changes this studio&apos;s WhatsApp
          marketing only, and the customer gets the reply below. Leave a box blank to use the
          default. {STUDIO_PLACEHOLDER} is replaced with the studio&apos;s name.
        </>
      )}>

      {state === 'loading' && (
        <Loading inline />
      )}
      {state === 'failed' && (
        <ErrorNote>Could not load these replies just now. Reload the page to try again.</ErrorNote>
      )}

      {state === 'ready' && FIELDS.map(({ key, label, hint }) => {
        const id = `wa-consent-${key}`
        const over = values[key].trim().length > CONSENT_COPY_MAX
        return (
          <div key={key} className="space-y-1">
            <label htmlFor={id} className="block text-sm font-medium text-un1t-text">{label}</label>
            <textarea
              id={id}
              rows={2}
              disabled={!editable || busy}
              placeholder={defaults[key] || ''}
              value={values[key]}
              onChange={(e) => { setSaved(false); setValues((v) => ({ ...v, [key]: e.target.value })) }}
              className={FULL}
            />
            <div className={`flex items-start justify-between gap-2 ${HINT}`}>
              <span>{hint}</span>
              <span className={over ? 'whitespace-nowrap font-semibold text-un1t-danger' : 'whitespace-nowrap'}>
                {values[key].trim().length}/{CONSENT_COPY_MAX}
              </span>
            </div>
            <div className={`break-words ${HINT}`}>Customer sees: {preview(key)}</div>
          </div>
        )
      })}

      <ErrorNote>{error}</ErrorNote>
      {state === 'ready' && editable && (
        <SaveRow
          onSave={save}
          saving={busy}
          disabled={FIELDS.some(({ key }) => values[key].trim().length > CONSENT_COPY_MAX)}
          label="Save replies"
          saved={saved && <SavedNote />}
        />
      )}
      {state === 'ready' && !editable && (
        <p className={HINT}>An owner or manager can change these.</p>
      )}
    </Group>
  )
}
