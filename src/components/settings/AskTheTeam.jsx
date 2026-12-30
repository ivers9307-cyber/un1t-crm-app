'use client'
// ONEASK.1 — an owner asks people who already work here for one thing. Who and
// what are both their choice, so nothing is chosen for them, and they see that
// it sends an email before it does.
import { useState } from 'react'
import { Button, Modal } from '@/components/ui'
import NoteStrip from '../NoteStrip'
import { post } from './staff-post'

const people_ = (n) => (n === 1 ? '1 person' : `${n} people`)
// The keys of ASK_STEPS (my-setup.js), in the words the owner chooses by.
const STEPS = [
  ['details', 'Check their details', 'Name, job and start date'],
  ['policies', 'Agree to the policies', 'Only the ones they have not agreed to yet'],
  ['photo', 'Add a photo', 'A new headshot, which you check'],
  ['app', 'Get the app', 'With links to both app stores'],
]
const ROW = 'flex min-h-[44px] cursor-pointer items-center gap-3 py-2 text-sm text-un1t-text'
const LEGEND = 'text-sm font-semibold text-un1t-text'

export default function AskTheTeam({ people, onDone }) {
  const [open, setOpen] = useState(false)
  if (people.length === 0) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-un1t-border px-4 py-3">
      <div className="min-w-0 flex-[1_1_260px]">
        <p className="text-sm font-medium text-un1t-text">Need something from somebody already on the team?</p>
        <p className="mt-0.5 text-sm text-un1t-subtle">Ask for one thing at a time. It is all they are shown.</p>
      </div>
      <Button size="sm" variant="secondary" className="max-md:min-h-[44px]" onClick={() => setOpen(true)}>Ask for one step</Button>
      {open && <Choose people={people} onClose={() => setOpen(false)} onDone={(note) => { setOpen(false); onDone(note) }} />}
    </div>
  )
}

/** What happened, in one line. */
function said({ asked, emailed, already, failed, limited }) {
  const missed = asked - emailed
  const parts = [
    emailed && `We emailed ${people_(emailed)}.`,
    already && `${people_(already)} had already done it, so we did not email them.`,
    missed && `${missed === 1 ? '1 email' : `${missed} emails`} could not be sent. Send again from the list.`,
    failed && `${people_(failed)} could not be asked. Try again.`,
    limited && `${people_(limited)} had several emails from us just now. Try again in 15 minutes.`,
  ].filter(Boolean)
  return { tone: missed || failed || limited ? 'rose' : 'apricot', text: parts.join(' ') || 'They were asked a moment ago.' }
}

function Choose({ people, onClose, onDone }) {
  const [chosen, setChosen] = useState(() => new Set())
  const [step, setStep] = useState(null)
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
    const { data, error: problem } = await post('ask-setup', { profile_ids: [...chosen], step }, 'No answer came back, so some may have been asked. Reload to check.')
    setBusy(false)
    if (problem) setError(problem)
    else onDone(said(data))
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="Ask for one step"
      footer={(
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button loading={busy} disabled={chosen.size === 0 || !step} onClick={ask}>{chosen.size ? `Email ${people_(chosen.size)}` : 'Send email'}</Button>
        </>
      )}
    >
      {error && <NoteStrip tone="rose" className="mb-3">{error}</NoteStrip>}
      <fieldset>
        <legend className={LEGEND}>What do you need?</legend>
        <div className="mt-1 divide-y divide-un1t-border border-y border-un1t-border">
          {STEPS.map(([key, label, words]) => (
            <label key={key} className={ROW}>
              <input type="radio" name="ask-step" className="h-4 w-4 shrink-0 accent-un1t-accent" checked={step === key} onChange={() => setStep(key)} />
              <span className="min-w-0">{label} <span className="block text-un1t-subtle">{words}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="mt-5">
        <legend className={LEGEND}>Who from?</legend>
        <ul className="mt-1 divide-y divide-un1t-border border-y border-un1t-border">
          {people.map((p) => (
            <li key={p.profile_id}>
              <label className={ROW}>
                <input type="checkbox" className="h-4 w-4 shrink-0 accent-un1t-accent" checked={chosen.has(p.profile_id)} onChange={() => flip(p.profile_id)} />
                <span className="min-w-0">{p.full_name} <span className="text-un1t-subtle">{p.location_name}</span></span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <p className="mt-4 text-sm text-un1t-subtle">Each person gets one email, and sees this step in the CRM and the app until it is done. Nothing is locked and nothing else reminds them. If they still have a step to do, this one replaces it.</p>
    </Modal>
  )
}
