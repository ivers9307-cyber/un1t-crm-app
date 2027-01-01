'use client'
// HANDOVER.2 — the words of a handover note, for a new one and for a change.
import { useState } from 'react'
import { Button, Field } from '@/components/ui'
import { HANDOVER_MAX, normaliseHandover } from '@shared/shift-handover'

export default function NoteForm({ id, start = '', saveLabel, onSave, onCancel }) {
  const [body, setBody] = useState(start)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function submit(e) {
    e.preventDefault()
    const words = normaliseHandover(body)
    if (!words) { setError('Write the note first.'); return }
    setBusy(true); setError(null)
    try {
      await onSave(words)
      setBody('')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <Field id={id} label="What should the next team know?" hint={`Leave out health and payment details. ${body.length} of ${HANDOVER_MAX}`} error={error}>
        {(p) => (
          <textarea
            {...p} rows={3} maxLength={HANDOVER_MAX} value={body} onChange={(e) => setBody(e.target.value)}
            className="w-full rounded-lg border border-un1t-border bg-un1t-bg px-3 py-2 text-base text-un1t-text md:text-sm"
          />
        )}
      </Field>
      <div className="mt-3 flex gap-2">
        <Button type="submit" loading={busy}>{saveLabel}</Button>
        {onCancel && <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  )
}
