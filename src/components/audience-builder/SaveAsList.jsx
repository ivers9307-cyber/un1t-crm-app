'use client'

import { useId, useState } from 'react'
import { Button } from '@/components/ui'
import { INPUT } from '../field-classes'
import { stripUnsetFilterRows } from '@/lib/audience-filter'

// AUDLISTS.1 — "Save as list": freeze the people the current filters match
// as a named list at the studio (POST /api/contacts/lists), which any later
// audience can include or exclude with "On a saved list". Not a <form>: the
// builder sits inside its host's form, so Enter is handled here and every
// button is type="button".
export default function SaveAsList({ filter, locationId, onSaved }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null) // { ok, text }
  const inputId = useId()

  async function save() {
    const trimmed = name.trim()
    if (!trimmed || busy) return
    setBusy(true)
    setMessage(null)
    try {
      const res = await fetch('/api/contacts/lists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed, ...(locationId ? { location_id: locationId } : {}), audience_filter: stripUnsetFilterRows(filter) }),
      })
      const j = await res.json().catch(() => null)
      if (res.ok && j?.success) {
        setMessage({ ok: true, text: `Saved "${j.data.name}": ${j.data.people} ${j.data.people === 1 ? 'person' : 'people'}.` })
        setName('')
        setOpen(false)
        onSaved?.(j.data)
      } else {
        setMessage({ ok: false, text: j?.error || 'Could not save the list. Try again.' })
      }
    } catch {
      setMessage({ ok: false, text: 'Could not save the list. Try again.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="flex flex-wrap items-center gap-2">
      {!open ? (
        <Button variant="secondary" size="sm" onClick={() => { setOpen(true); setMessage(null) }}>Save as list</Button>
      ) : (
        <>
          <label htmlFor={inputId} className="sr-only">List name</label>
          <input
            id={inputId}
            type="text"
            value={name}
            maxLength={120}
            autoFocus
            placeholder="List name"
            onChange={e => setName(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') { e.preventDefault(); save() }
              if (e.key === 'Escape') { e.preventDefault(); setOpen(false) }
            }}
            className={INPUT}
          />
          <Button size="sm" disabled={busy || !name.trim()} onClick={save}>{busy ? 'Saving…' : 'Save'}</Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
        </>
      )}
      {/* Mounted only with something to say: the builder's own live regions
          (the search count, the audience count) are each queried as the one
          region of their kind, and an empty second one would shadow them. */}
      {message && (
        <span role={message.ok ? undefined : 'alert'} data-testid="save-as-list-message" className={`text-sm ${message.ok ? 'text-tone-mint-ink' : 'text-un1t-danger'}`}>{message.text}</span>
      )}
    </span>
  )
}
