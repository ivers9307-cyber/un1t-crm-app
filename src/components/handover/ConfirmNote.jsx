'use client'
// HANDOVER.2 — the question before a handover note is sorted or deleted.
// `asking` is { kind: 'sort' | 'delete', note }, or null when nothing is asked.
import { useState } from 'react'
import { ConfirmDialog } from '@/components/ui'
import { writeHandover } from './use-handovers'

const ASK = {
  sort: { title: 'Mark as sorted?', label: 'Mark as sorted', words: 'It comes off the list for everyone at this studio.', write: (id) => writeHandover(`/${id}/sorted`, 'POST') },
  delete: { title: 'Delete this note?', label: 'Delete note', danger: true, words: 'It is removed for everyone. This cannot be undone.', write: (id) => writeHandover(`/${id}`, 'DELETE') },
}

export default function ConfirmNote({ asking, onClose, onDone }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const ask = ASK[asking?.kind] || ASK.sort

  function close() { setError(null); onClose() }
  async function confirm() {
    setBusy(true); setError(null)
    try {
      await ask.write(asking.note.id)
      onClose()
      await onDone()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <ConfirmDialog open={!!asking} title={ask.title} confirmLabel={ask.label} danger={ask.danger} busy={busy} error={error} onConfirm={confirm} onClose={close}>
      {ask.words}
    </ConfirmDialog>
  )
}
