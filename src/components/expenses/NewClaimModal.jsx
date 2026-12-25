'use client'

import { useState } from 'react'
import { Button, Field, Modal } from '@/components/ui'
import { INPUT } from '../field-classes'
import { CARD_NOTE } from '../approvals/card-styles'

// Picks month + location + optional notes, and starts a draft.
export default function NewClaimModal({ locations, onClose, onCreated }) {
  const today = new Date()
  const defaultMonth = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}`
  const [month, setMonth] = useState(defaultMonth)
  const [locationId, setLocationId] = useState(locations[0]?.id || '')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function submit() {
    if (!locationId) { setError('Pick a location.'); return }
    setBusy(true); setError(null)
    try {
      const r = await fetch('/api/expenses', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ month, location_id: locationId, notes: notes || null }),
      })
      const j = await r.json()
      if (!j.success) throw new Error(j.error || 'The claim was not created.')
      onCreated(j.data.id)
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="New expense claim"
      dismissOnBackdrop={!notes.trim()}
      footer={(
        <>
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="button" loading={busy} disabled={!locationId} onClick={submit}>Create draft</Button>
        </>
      )}
    >
      <div className="space-y-4">
        <p className="text-sm text-un1t-subtle">Start a draft for a month. You can add line items and submit when ready.</p>
        <Field id="claim-month" label="Month">
          {(p) => <input {...p} type="month" value={month} onChange={(e) => setMonth(e.target.value)} className={`w-full ${INPUT}`} />}
        </Field>
        <Field id="claim-location" label="Location">
          {(p) => (
            <select {...p} value={locationId} onChange={(e) => setLocationId(e.target.value)} className={`w-full ${INPUT}`}>
              <option value="">Pick a location</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          )}
        </Field>
        <Field id="claim-notes" label="Notes (optional)">
          {(p) => <textarea {...p} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={2000} className={`w-full ${INPUT}`} />}
        </Field>
        {error && <p role="alert" className={CARD_NOTE.bad}>{error}</p>}
      </div>
    </Modal>
  )
}
