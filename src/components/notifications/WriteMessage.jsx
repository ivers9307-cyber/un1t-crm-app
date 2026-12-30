'use client'
// NOTIFCENTRE.1 — write to one person or to everyone at a studio. Nothing is
// sent before the review, which says how many people get it and whose phone
// rings. The key is made once per written message, so a second press (or a
// retry after a lost answer) never sends it twice.
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button, ConfirmDialog, Field, PageHeader } from '@/components/ui'
import { MESSAGE_BODY_MAX, MESSAGE_TITLE_MAX, peopleText, ringPreview } from '@shared/staff-notifications'
import { PAGE_WRAP } from './parts'

const FIELD = 'w-full rounded-lg border border-un1t-border bg-un1t-bg px-3 py-2 text-sm text-un1t-text'
const newKey = () => crypto.randomUUID()

export default function WriteMessage({ studios, startStudioId }) {
  const router = useRouter()
  const [studioId, setStudioId] = useState(startStudioId)
  const [options, setOptions] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [who, setWho] = useState('') // '' not chosen, 'everyone', or a person's id
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [problem, setProblem] = useState(null)
  const [review, setReview] = useState(false)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState(null)
  const key = useRef(null)
  const loads = useRef(0)

  async function load(id) {
    const turn = ++loads.current
    setOptions(null); setLoadError(null)
    const res = await fetch(`/api/staff-messages/options?location_id=${id}`).then((r) => r.json()).catch(() => null)
    if (turn !== loads.current) return null // another studio was chosen meanwhile
    if (!res?.success) { setLoadError(res?.error || 'Could not load who works here. Try again.'); return null }
    setOptions(res.data)
    return res.data
  }
  useEffect(() => { load(startStudioId) }, [startStudioId])

  const studio = studios.find((s) => s.id === studioId)
  const people = options?.recipients || []
  const chosen = who === 'everyone' ? people : people.filter((p) => p.id === who)
  const changed = (set) => (e) => { key.current = null; setProblem(null); set(e.target.value) }

  function toReview(e) {
    e.preventDefault()
    if (!chosen.length) return setProblem('Choose who gets it.')
    if (!title.trim()) return setProblem('Give it a title.')
    if (!body.trim()) return setProblem('Write the message.')
    key.current ||= newKey()
    setProblem(null); setSendError(null); setReview(true)
  }

  async function send() {
    setSending(true); setSendError(null)
    const res = await fetch('/api/staff-messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        location_id: studioId, title, body, client_key: key.current,
        ...(who === 'everyone' ? { audience: 'everyone' } : { audience: 'one', profile_id: who }),
      }),
    }).then((r) => r.json()).catch(() => null)
    if (res?.success) { router.push('/notifications?tab=sent'); router.refresh(); return }
    setSendError(res?.issues?.[0]?.message || res?.error || 'No answer from the server. Press again: it will not be sent twice.')
    setSending(false)
  }

  return (
    <div className={PAGE_WRAP}>
      <PageHeader title="Write a message" context="To your staff, on their phone and in their notifications" />
      <form onSubmit={toReview} className="max-w-xl space-y-4">
        {studios.length > 1 && (
          <Field id="message-studio" label="Studio">
            {(p) => (
              <select {...p} className={FIELD} value={studioId} onChange={(e) => { key.current = null; setWho(''); setStudioId(e.target.value); load(e.target.value) }}>
                {studios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            )}
          </Field>
        )}
        <Field id="message-who" label="Who gets it" error={loadError}>
          {(p) => (
            <select {...p} className={FIELD} value={who} disabled={!options || people.length === 0} onChange={changed(setWho)}>
              <option value="">{!options ? (loadError ? 'Not loaded' : 'Loading…') : people.length ? 'Choose' : 'Nobody else works here yet'}</option>
              {people.length > 0 && <option value="everyone">Everyone else at {studio?.name} ({people.length})</option>}
              {people.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          )}
        </Field>
        {loadError && <Button type="button" variant="secondary" size="sm" onClick={() => load(studioId)}>Try again</Button>}
        <Field id="message-title" label="Title" hint={`${title.length} of ${MESSAGE_TITLE_MAX}`}>
          {(p) => <input {...p} type="text" className={FIELD} maxLength={MESSAGE_TITLE_MAX} value={title} onChange={changed(setTitle)} />}
        </Field>
        <Field id="message-body" label="Message" hint={`Do not put customer details in it. ${body.length} of ${MESSAGE_BODY_MAX}`}>
          {(p) => <textarea {...p} rows={5} className={FIELD} maxLength={MESSAGE_BODY_MAX} value={body} onChange={changed(setBody)} />}
        </Field>
        {problem && <p role="alert" className="text-sm font-semibold text-un1t-danger">{problem}</p>}
        <Button type="submit" disabled={!options}>Review and send</Button>
      </form>

      <ConfirmDialog
        open={review}
        title={who === 'everyone' ? `Send to ${peopleText(chosen.length)}?` : `Send to ${chosen[0]?.name}?`}
        confirmLabel={who === 'everyone' ? `Send to ${peopleText(chosen.length)}` : 'Send message'}
        cancelLabel="Go back"
        busy={sending}
        error={sendError}
        onConfirm={send}
        onClose={() => setReview(false)}
      >
        <p>{who === 'everyone' ? `Everyone who works at ${studio?.name}, apart from you, will see this in their notifications.` : `Only ${chosen[0]?.name} will see this.`}</p>
        <div className="my-3 rounded-xl bg-un1t-surface p-3">
          <p className="break-words font-bold">{title.trim()}</p>
          <p className="mt-0.5 whitespace-pre-line break-words">{body.trim()}</p>
        </div>
        <p>{ringPreview(chosen, options?.rings_now)}</p>
      </ConfirmDialog>
    </div>
  )
}
