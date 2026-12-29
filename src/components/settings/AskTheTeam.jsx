'use client'
// ONBOARD.8 — people who already work here are asked for their details, their
// agreement to the policies and a photo. An owner chooses who, and sees that it
// sends an email before it does.
import { useState } from 'react'
import { Button, Modal } from '@/components/ui'
import NoteStrip from '../NoteStrip'
import { post } from './staff-post'

const people_ = (n) => (n === 1 ? '1 person' : `${n} people`)

export default function AskTheTeam({ people, onDone }) {
  const [open, setOpen] = useState(false)
  if (people.length === 0) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-un1t-border px-4 py-3">
      <div className="min-w-0 flex-[1_1_260px]">
        <p className="text-sm font-medium text-un1t-text">{people_(people.length)} already on the team {people.length === 1 ? 'is' : 'are'} not on this list</p>
        <p className="mt-0.5 text-sm text-un1t-subtle">Ask them to check their details, agree to the policies and add a photo.</p>
      </div>
      <Button size="sm" className="max-md:min-h-[44px]" onClick={() => setOpen(true)}>Choose who to ask</Button>
      {open && <Choose people={people} onClose={() => setOpen(false)} onDone={(note) => { setOpen(false); onDone(note) }} />}
    </div>
  )
}

function Choose({ people, onClose, onDone }) {
  const [chosen, setChosen] = useState(() => new Set(people.map((p) => p.profile_id)))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const flip = (id) => setChosen((was) => {
    const next = new Set(was)
    if (!next.delete(id)) next.add(id)
    return next
  })
  async function ask() {
    if (busy) return
    setBusy(true); setError(null)
    const { data, error: problem } = await post('ask-setup', { profile_ids: [...chosen] }, 'No answer came back, so some may have been asked. Reload to check.')
    setBusy(false)
    if (problem) { setError(problem); return }
    const missed = data.asked - data.emailed
    onDone(missed
      ? { tone: 'rose', text: `${people_(data.asked)} added, but ${missed === 1 ? '1 email' : `${missed} emails`} could not be sent. Send again from the list.` }
      : { tone: 'apricot', text: `We emailed ${people_(data.asked)}.` })
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="Ask the team"
      footer={(
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button loading={busy} disabled={chosen.size === 0} onClick={ask}>Email {people_(chosen.size)}</Button>
        </>
      )}
    >
      {error && <NoteStrip tone="rose" className="mb-3">{error}</NoteStrip>}
      <p className="text-sm text-un1t-subtle">Each person gets one email now. After two weeks the CRM and the app remind them until they have finished. Nothing is locked, and their doors stay as they are.</p>
      <ul className="mt-3 divide-y divide-un1t-border border-y border-un1t-border">
        {people.map((p) => (
          <li key={p.profile_id}>
            <label className="flex min-h-[44px] cursor-pointer items-center gap-3 py-2 text-sm text-un1t-text">
              <input type="checkbox" className="h-4 w-4 shrink-0 accent-un1t-accent" checked={chosen.has(p.profile_id)} onChange={() => flip(p.profile_id)} />
              <span className="min-w-0">{p.full_name} <span className="text-un1t-subtle">{p.location_name}</span></span>
            </label>
          </li>
        ))}
      </ul>
    </Modal>
  )
}
