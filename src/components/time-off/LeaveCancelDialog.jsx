'use client'

import { useState } from 'react'
import { Modal, Button, Field } from '@/components/ui'
import { INPUT } from '../field-classes'
import { CARD_NOTE } from '../approvals/card-styles'
import { TYPE_CONFIG, FALLBACK_TYPE } from './types'

// LEAVECANCEL.1 — one dialog, three jobs: the requester ASKS an owner to
// cancel their approved leave; an owner APPROVES or DECLINES that. Each takes
// an optional note. A refusal is shown here, in the server's own words, and
// the dialog stays open.
const CANCEL_DIALOG = {
  ask: {
    title: 'Cancel approved leave',
    body: () => 'This leave is approved, so cancelling it needs an owner\'s approval. It stays approved until they decide, and you can withdraw the request at any time.',
    noteLabel: () => 'Reason (optional)',
    submit: 'Ask an owner',
    keep: 'Keep my leave',
  },
  approve: {
    title: 'Approve cancellation',
    body: (name) => `${name}'s leave will be cancelled. Any holiday days go back to their allowance, and they can be rostered on those dates again.`,
    noteLabel: (name) => `Note to ${name} (optional)`,
    submit: 'Approve cancellation',
    keep: 'Not now',
  },
  reject: {
    title: 'Decline cancellation',
    body: (name) => `${name}'s leave stays approved and they will be told.`,
    noteLabel: (name) => `Note to ${name} (optional)`,
    submit: 'Decline cancellation',
    keep: 'Not now',
  },
}

export default function LeaveCancelDialog({ mode, req, onClose, onSubmit }) {
  const copy = CANCEL_DIALOG[mode]
  const name = req.profiles?.full_name || 'This person'
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  async function handleSubmit(e) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const failed = await onSubmit(note.trim())
    // On success the parent has already unmounted this dialog.
    if (failed) { setError(failed); setSaving(false) }
  }

  return (
    <Modal open onClose={onClose} title={copy.title} dismissOnBackdrop={!note.trim()}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-sm text-un1t-text">{copy.body(name)}</p>
        <p className="text-sm text-un1t-subtle">
          {(TYPE_CONFIG[req.type] || FALLBACK_TYPE).label} · {req.start_date}{req.start_date !== req.end_date ? ` to ${req.end_date}` : ''} · {req.total_days} day{Number(req.total_days) === 1 ? '' : 's'}
        </p>
        {error && (
          <div role="alert" className={CARD_NOTE.bad}>
            {error}
          </div>
        )}
        <Field id="leave-cancel-note" label={copy.noteLabel(name)}>
          {(p) => <textarea {...p} value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={2000} className={`w-full resize-none ${INPUT}`} />}
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>{copy.keep}</Button>
          <Button type="submit" loading={saving}>{copy.submit}</Button>
        </div>
      </form>
    </Modal>
  )
}
