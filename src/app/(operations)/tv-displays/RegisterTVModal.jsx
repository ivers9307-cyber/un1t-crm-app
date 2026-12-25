'use client'

import { useState } from 'react'
import { Button, Field } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import EditorFrame from './EditorFrame'

// ── Register modal ──────────────────────────────────────────────

export default function RegisterTVModal({ onClose, onCreate }) {
  const [label, setLabel] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  async function submit() {
    if (!label.trim()) return
    setSaving(true)
    setError(null)
    // A refusal comes back as words; the window stays open with what was typed.
    try { setError((await onCreate(label.trim())) || null) } finally { setSaving(false) }
  }

  return (
    <EditorFrame
      onClose={onClose}
      title="Register a TV"
      footer={
        <>
          <Button variant="secondary" className="max-md:h-11" onClick={onClose}>Cancel</Button>
          <Button className="max-md:h-11" onClick={submit} loading={saving} disabled={!label.trim()}>Register</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field
          id="tv-label"
          label="Label"
          hint="A unique URL gets generated. Paste it into UC Cast Pro's Web URL content source on the device."
        >
          {(props) => (
            <input {...props} autoFocus value={label} onChange={e => setLabel(e.target.value)} placeholder="e.g. Lobby TV" className={`${INPUT} w-full`} />
          )}
        </Field>
        {error && <NoteStrip>{error}</NoteStrip>}
      </div>
    </EditorFrame>
  )
}
