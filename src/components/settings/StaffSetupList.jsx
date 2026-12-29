'use client'
// ONBOARD.3 — the Setup tab: how far each person has got, and whose move it is.
// ONBOARD.8 — and asking the people who already work here to do the same.
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button, Field, Modal, Tag } from '@/components/ui'
import { formatRecordDay } from '@/lib/record-time'
import { jobTitleOf } from '@/lib/job-positions'
import { INPUT, TEXT_LINK } from '../field-classes'
import NoteStrip from '../NoteStrip'
import AskTheTeam from './AskTheTeam'
import { post } from './staff-post'

const DAY = { weekday: 'short', day: 'numeric', month: 'short' }
const STATE = {
  failed: ['rose', 'Failed'],
  you: ['apricot', 'Waiting on you'],
  them: ['plum', 'Waiting on them'],
  admin: ['neutral', 'Waiting on an admin'],
  unknown: ['neutral', 'Could not check'],
  later: ['neutral', 'Not yet'],
  done: ['mint', 'Done'],
}
const LINK = `inline-flex min-h-[44px] items-center text-sm md:min-h-[32px] ${TEXT_LINK}`

const send = async (id, body) => (await post(`${id}/welcome`, body, 'No answer came back, so it may or may not have been sent. Reload to check.')).error || null

export default function StaffSetupList({ rows, notAsked = [] }) {
  const router = useRouter()
  const [busy, setBusy] = useState(null)
  const [note, setNote] = useState(null) // { tone, text }
  const [fixing, setFixing] = useState(null)

  async function again(r) {
    if (busy) return
    setBusy(r.profile_id)
    const problem = await send(r.profile_id, {})
    setBusy(null)
    setNote(problem ? { tone: 'rose', text: problem } : { tone: 'apricot', text: r.here_before ? `Email sent to ${r.full_name}.` : `Welcome email sent to ${r.full_name}.` })
    router.refresh()
  }

  async function checkPhoto(r, clear) {
    if (busy) return
    setBusy(`photo:${r.profile_id}`)
    const { data, error } = await post(`${r.profile_id}/photo`, { clear, photo_at: r.photo.at }, 'No answer came back. Reload to see whether it was saved.')
    setBusy(null)
    if (error) setNote({ tone: 'rose', text: error })
    else if (clear) setNote({ tone: 'apricot', text: `${r.full_name}'s photo is accepted.` })
    else setNote(data.emailed ? { tone: 'apricot', text: `We emailed ${r.full_name} to ask for a clearer photo.` } : { tone: 'rose', text: `The email to ${r.full_name} could not be sent. Ask them for a clearer photo yourself.` })
    router.refresh()
  }

  async function onPaper(r) {
    if (busy) return
    setBusy(`paper:${r.profile_id}`)
    const { error } = await post(`${r.profile_id}/paper-contract`, { location_id: r.location_id }, 'No answer came back. Reload to see whether it was saved.')
    setBusy(null)
    setNote(error ? { tone: 'rose', text: error } : { tone: 'apricot', text: `We will not ask for a contract for ${r.full_name}.` })
    router.refresh()
  }

  return (
    <div className="space-y-3">
      {note && <NoteStrip tone={note.tone} onDismiss={() => setNote(null)}>{note.text}</NoteStrip>}
      <AskTheTeam people={notAsked} onDone={(done) => { setNote(done); router.refresh() }} />
      {rows.length === 0 ? (
        <p className="border-y border-un1t-border py-8 text-center text-sm text-un1t-subtle">
          Nobody is being set up. People you add from now on appear here until they are ready.
        </p>
      ) : (
        <ul className="divide-y divide-un1t-border border-y border-un1t-border">
          {rows.map((r) => <Person key={r.profile_id} r={r} busy={busy} onSend={again} onFix={setFixing} onPhoto={checkPhoto} onPaper={onPaper} />)}
        </ul>
      )}
      {fixing && (
        <FixEmail
          person={fixing}
          onClose={() => setFixing(null)}
          onDone={(text) => { setFixing(null); setNote({ tone: 'apricot', text }); router.refresh() }}
        />
      )}
    </div>
  )
}

function Person({ r, busy, onSend, onFix, onPhoto, onPaper }) {
  const [tone, words] = STATE[r.state]
  const about = [jobTitleOf(r.position), r.location_name, r.start && `starts ${formatRecordDay(r.start, null, DAY)}`].filter(Boolean).join(', ')
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-[1_1_260px]">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-un1t-text">{r.full_name} <Tag tone={tone}>{words}</Tag></p>
          <p className="mt-0.5 text-sm text-un1t-subtle">{about}</p>
          {r.next && <p className="mt-0.5 text-sm text-un1t-text">{r.next.label}: {r.next.words}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {r.state === 'you' && r.next?.link && <Link href={r.next.link.href} className={LINK}>{r.next.link.label}<span className="sr-only"> for {r.full_name}</span></Link>}
          {r.can_say_paper && (
            <Button size="sm" variant="ghost" className="max-md:min-h-[44px]" disabled={!!busy} loading={busy === `paper:${r.profile_id}`} aria-label={`The contract of ${r.full_name} was signed on paper`} onClick={() => onPaper(r)}>Signed on paper</Button>
          )}
          {r.can_fix_email && (
            <Button size="sm" variant="ghost" className="max-md:min-h-[44px]" aria-label={`Change email for ${r.full_name}`} onClick={() => onFix(r)}>Change email</Button>
          )}
          {r.can_send && (
            <Button size="sm" variant={r.state === 'failed' ? 'primary' : 'secondary'} className="max-md:min-h-[44px]" disabled={!!busy} loading={busy === r.profile_id} aria-label={`Send the ${r.here_before ? '' : 'welcome '}email to ${r.full_name} again`} onClick={() => onSend(r)}>
              Send email again
            </Button>
          )}
        </div>
      </div>
      {r.photo && (
        <div className="mt-3 flex flex-wrap items-center gap-4 rounded-lg border border-un1t-border p-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={r.photo.url} alt={`${r.full_name}'s new photo`} className="h-28 w-28 shrink-0 rounded-lg object-cover" />
          <div className="min-w-0 flex-[1_1_220px]">
            <p className="text-sm font-medium text-un1t-text">Is this a clear headshot of {r.full_name}?</p>
            <p className="mt-0.5 text-sm text-un1t-subtle">{r.here_before ? 'Accept it, or ask for a clearer one.' : 'Their doors stay off until you accept it.'}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" className="max-md:min-h-[44px]" disabled={!!busy} aria-label={`Accept the photo of ${r.full_name}`} onClick={() => onPhoto(r, true)}>Yes, accept it</Button>
              <Button size="sm" variant="secondary" className="max-md:min-h-[44px]" disabled={!!busy} aria-label={`Ask ${r.full_name} for another photo`} onClick={() => onPhoto(r, false)}>Ask for another</Button>
            </div>
          </div>
        </div>
      )}
      <details className="mt-1">
        <summary className={`cursor-pointer ${LINK}`}>All steps<span className="sr-only"> for {r.full_name}</span></summary>
        <dl className="mt-1 grid gap-y-2 text-sm sm:max-w-[520px]">
          {r.steps.map((s) => (
            <div key={s.key} className="flex justify-between gap-4">
              <dt className="shrink-0 text-un1t-subtle">{s.label}</dt>
              <dd className="text-right text-un1t-text">{s.words}</dd>
            </div>
          ))}
        </dl>
        <Link href={`/settings/staff/${r.profile_id}`} className={LINK}>Open their profile</Link>
      </details>
    </li>
  )
}

function FixEmail({ person, onClose, onDone }) {
  const [email, setEmail] = useState(person.email || '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  async function submit(e) {
    e.preventDefault()
    if (saving) return
    setSaving(true); setError(null)
    const problem = await send(person.profile_id, { email })
    setSaving(false)
    if (problem) setError(problem)
    else onDone(`Welcome email sent to ${person.full_name} at ${email.trim()}.`)
  }
  return (
    <Modal open onClose={onClose} title={`Change email for ${person.full_name}`}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-un1t-subtle">They sign in with this address. We send the welcome email to it straight away.</p>
        <Field id="fix-email" label="Email" error={error}>
          {(p) => <input {...p} type="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} className={`w-full ${INPUT}`} />}
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={saving} disabled={!email.trim()}>Save and send</Button>
        </div>
      </form>
    </Modal>
  )
}
