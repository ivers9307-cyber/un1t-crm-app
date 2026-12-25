'use client'

// A car's notes, newest first. Two kinds:
//   - 'manual': typed here
//   - 'system': added by the CRM (a new deposit link leaves one with its
//     address, so it can be copied again later)

import { useEffect, useState, useCallback } from 'react'
import { Copy } from 'lucide-react'
import { formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'
import { Button, Tag } from '@/components/ui'
import { INPUT, TEXT_LINK } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { useAsk } from '@/components/use-ask'
import { changeProblem, readProblem } from '@/components/money/answers'
import { Card, HINT, ON_CARD } from './parts'

const WHEN = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }

export default function NotesCard({ carId, zone }) {
  const [notes, setNotes] = useState(null)
  const [content, setContent] = useState('')
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState(null)
  const [ask, askDialog] = useAsk()

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/cars/${carId}/notes`)
      const j = await res.json()
      if (!j.success) throw new Error(j.error || 'The notes did not load.')
      setNotes(j.notes || []); setError(null)
    } catch (e) {
      setError(readProblem(e, 'the notes'))
    }
  }, [carId])
  useEffect(() => { load() }, [load])

  async function add(e) {
    e.preventDefault()
    if (!content.trim()) return
    setAdding(true); setError(null)
    try {
      const res = await fetch(`/api/cars/${carId}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: content.trim() }),
      })
      const j = await res.json()
      if (!j.success) throw new Error(j.error || 'The note was not added.')
      setNotes((prev) => [j.note, ...(prev || [])])
      setContent('')
    } catch (err) {
      setError(changeProblem(err))
    } finally {
      setAdding(false)
    }
  }

  async function remove(noteId) {
    if (!(await ask({ title: 'Delete this note?', confirmLabel: 'Delete note', danger: true }))) return
    setError(null)
    try {
      const res = await fetch(`/api/cars/${carId}/notes/${noteId}`, { method: 'DELETE' })
      const j = await res.json()
      if (!j.success) throw new Error(j.error || 'The note was not deleted.')
      setNotes((prev) => (prev || []).filter((n) => n.id !== noteId))
    } catch (e) {
      setError(changeProblem(e))
    }
  }

  return (
    <Card title={notes?.length ? `Notes (${notes.length})` : 'Notes'}>
      <form onSubmit={add} className="space-y-2">
        <textarea value={content} onChange={(e) => setContent(e.target.value)} aria-label="New note" placeholder="Add a note about this car" rows={2} className={`${INPUT} w-full resize-y`} />
        <Button type="submit" variant="secondary" size="sm" className={ON_CARD} loading={adding} disabled={!content.trim()}>Add note</Button>
      </form>

      {error && <NoteStrip>{error}</NoteStrip>}

      {notes === null ? (
        error
          ? <Button variant="secondary" size="sm" className={ON_CARD} onClick={load}>Try again</Button>
          : <p className={HINT}>Loading…</p>
      ) : notes.length === 0 ? (
        <p className={HINT}>No notes yet.</p>
      ) : (
        <ul className="divide-y divide-un1t-border border-t border-un1t-border">
          {notes.map((n) => <NoteRow key={n.id} note={n} zone={zone} onDelete={() => remove(n.id)} />)}
        </ul>
      )}
      {askDialog}
    </Card>
  )
}

function NoteRow({ note, zone, onDelete }) {
  const viewerZone = useViewerZone()
  return (
    <li className="py-3">
      <NoteContent content={note.content} />
      <div className="mt-1 flex items-center justify-between gap-2">
        <p className={HINT}>
          {note.kind === 'system' ? <Tag className="mr-1.5">Added by the CRM</Tag> : `${note.profiles?.full_name || 'Staff'}, `}
          {formatRecordTime(note.created_at, zone, WHEN, 'en-IE', viewerZone)}
        </p>
        <Button variant="ghost" size="sm" className={ON_CARD} aria-label="Delete note" onClick={onDelete}>Delete</Button>
      </div>
    </li>
  )
}

// A line that starts with a web address (a deposit link) can be opened or copied.
function NoteContent({ content }) {
  return (
    <div className="whitespace-pre-wrap break-words text-sm text-un1t-text green:text-[15px]">
      {content.split('\n').map((line, i) => {
        const url = line.match(/^(https?:\/\/\S+)(.*)$/)
        if (!url) return <div key={i}>{line || ' '}</div>
        return (
          <div key={i} className="my-1">
            <a href={url[1]} target="_blank" rel="noreferrer" className={`${TEXT_LINK} inline-block break-all max-md:py-2.5`}>{url[1]}</a>
            {url[2] && <span className="text-un1t-subtle">{url[2]}</span>}
            <div className="mt-1"><CopyButton value={url[1]} /></div>
          </div>
        )
      })}
    </div>
  )
}

function CopyButton({ value }) {
  const [copied, setCopied] = useState(false)
  function copy() {
    navigator.clipboard.writeText(value).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    }).catch(() => {})
  }
  return <Button variant="secondary" size="sm" icon={Copy} className={ON_CARD} onClick={copy}>{copied ? 'Copied' : 'Copy link'}</Button>
}
