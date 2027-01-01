'use client'
// HANDOVER.1 — "Handover" on /dashboard/today: what the last people on at this
// studio left, until somebody marks it sorted. Left from the phone; read and
// sorted here too. Draws nothing when there is none; a failed read says so.
// It sits at the top of the page, so the page sends the notes with it (`initial`)
// and nothing below is pushed down late. They are still read again here, so a
// page kept by the Back button never goes on showing a sorted note.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, ConfirmDialog } from '@/components/ui'
import { ActionRow, Notice, Rows, Section } from '@/components/dashboard/Report'
import { handoverWhen } from '@shared/shift-handover'

export default function HandoverNotes({ locationId, initial = null, className }) {
  const [data, setData] = useState(initial)
  const [failed, setFailed] = useState(false)
  const [asking, setAsking] = useState(null) // the note being marked as sorted
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const latest = useRef(0)

  const load = useCallback(async () => {
    if (!locationId) return
    const mine = ++latest.current
    try {
      const res = await fetch(`/api/schedule/handovers?location_id=${encodeURIComponent(locationId)}`)
      const json = await res.json().catch(() => ({}))
      if (mine !== latest.current) return
      setFailed(!(res.ok && json.success))
      if (res.ok && json.success) setData(json.data)
    } catch {
      if (mine === latest.current) setFailed(true)
    }
  }, [locationId])
  useEffect(() => { load(); return () => { latest.current += 1 } }, [load, initial])

  async function sort() {
    setBusy(true); setError(null)
    try {
      const res = await fetch(`/api/schedule/handovers/${asking.id}/sorted`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) throw new Error(json.error)
      setAsking(null)
      await load()
    } catch (err) {
      setError(err?.message || 'Could not mark it as sorted. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const notes = data?.notes || []
  if (!notes.length && !failed) return null
  return (
    <Section className={className} title="Handover" count={notes.length || null}>
      {failed && <Notice role="alert" tone="rose" className="mt-3">Could not load the handover notes. Refresh the page to try again.</Notice>}
      {notes.length > 0 && (
        <Rows>
          {notes.map((n) => (
            <ActionRow
              key={n.id}
              title={<span className="whitespace-pre-line">{n.body}</span>}
              subtitle={`${n.mine ? 'You' : n.author}, ${handoverWhen(n.created_at, data.timezone)}${n.edited ? ', edited' : ''}`}
              actions={data.can_sort ? (
                <Button type="button" variant="secondary" aria-label={`Mark as sorted: ${n.body}`} onClick={() => { setError(null); setAsking(n) }}>Sorted</Button>
              ) : null}
            />
          ))}
        </Rows>
      )}
      <ConfirmDialog
        open={!!asking}
        title="Mark as sorted?"
        confirmLabel="Mark as sorted"
        busy={busy}
        error={error}
        onConfirm={sort}
        onClose={() => setAsking(null)}
      >
        It comes off the list for everyone at this studio.
      </ConfirmDialog>
    </Section>
  )
}
