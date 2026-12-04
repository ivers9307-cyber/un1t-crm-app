'use client'

// MCPAGENT.2 — add or edit one job of an agent (spec 2.6): what it is, the
// time on the studio's own clock, the days, and the people it is emailed to.
// People are picked from the studio's candidates (staff assigned there who
// hold Contacts): an address is never typed. A person already on the list who
// no longer qualifies stays ticked, marked as skipped, until the admin takes
// them off; the server judges the list again at send time.

import { useEffect, useId, useState } from 'react'
import { Button, Modal } from '@/components/ui'
import { callAgentApi, ErrorLine } from './AgentRunHistory'

const SAVE_FAILED = 'Could not save the job just now.'

/** ISO weekdays, as the routes take them: 1 is Monday, 7 is Sunday. */
export const DAY_LABELS = Object.freeze(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
const DEFAULT_DAYS = [1, 2, 3, 4, 5]
const DEFAULT_TIME = '07:00'

const inputClass = 'w-full rounded-md border border-un1t-border bg-white px-2 py-1.5 text-sm text-un1t-text'
const labelClass = 'flex flex-col gap-1 text-xs text-un1t-text'
const hintClass = 'text-xs text-un1t-muted'
const checkClass = 'h-4 w-4 rounded border-un1t-border'

const toggled = (list, value) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value])

/**
 * @param {object} props
 * @param {string} props.agentId
 * @param {object|null} props.job  the JobView being edited; null adds a job
 * @param {Array<{ key: string, label: string, description: string, reader_permission_label?: string|null }>} props.kinds  from the jobs GET
 * @param {(job: object) => void} props.onSaved  the saved JobView
 * @param {() => void} props.onClose
 */
export default function AgentJobDialog({ agentId, job, kinds = [], onSaved, onClose }) {
  const uid = useId()
  const [kind, setKind] = useState(job?.kind || kinds[0]?.key || '')
  const [time, setTime] = useState(job?.local_time || DEFAULT_TIME)
  const [days, setDays] = useState(job?.days || DEFAULT_DAYS)
  const [picked, setPicked] = useState(() => (job?.recipients || []).map((person) => person.id))
  const [sendWhenEmpty, setSendWhenEmpty] = useState(job?.send_when_empty === true)
  const [candidates, setCandidates] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    let live = true
    // Who can be picked depends on the kind: the business brief also needs the Business dashboard.
    setCandidates(null)
    callAgentApi('GET', `/${agentId}/recipient-candidates${kind ? `?kind=${encodeURIComponent(kind)}` : ''}`, undefined, 'Could not load the people just now.').then((out) => {
      if (!live) return
      if (out.ok) setCandidates(out.data?.candidates || [])
      else setLoadError(out.error)
    })
    return () => { live = false }
  }, [agentId, kind])

  // The people who can be picked, then anyone already on the list who no
  // longer can: they stay visible so the admin can take them off.
  const candidateIds = new Set((candidates || []).map((person) => person.id))
  const people = [
    ...(candidates || []).map((person) => ({ id: person.id, full_name: person.full_name, qualifies: true })),
    ...(job?.recipients || []).filter((person) => !candidateIds.has(person.id)).map((person) => ({ id: person.id, full_name: person.full_name, qualifies: false })),
  ]
  const kindInfo = kinds.find((k) => k.key === kind)
  const description = kindInfo?.description
  const holds = kindInfo?.reader_permission_label ? `Contacts and ${kindInfo.reader_permission_label}` : 'Contacts'

  async function save() {
    setSaving(true)
    setError(null)
    const body = {
      kind,
      local_time: time,
      days: [...days].sort((a, b) => a - b),
      recipient_ids: people.filter((person) => picked.includes(person.id)).map((person) => person.id),
      send_when_empty: sendWhenEmpty,
    }
    const out = job
      ? await callAgentApi('PATCH', `/${agentId}/jobs/${job.id}`, body, SAVE_FAILED)
      : await callAgentApi('POST', `/${agentId}/jobs`, body, SAVE_FAILED)
    setSaving(false)
    if (!out.ok || !out.data?.job) { setError(out.error || SAVE_FAILED); return }
    onSaved(out.data.job)
  }

  // The list is sent as shown, so it cannot be saved before it has loaded.
  const canSave = Boolean(kind) && /^\d{2}:\d{2}$/.test(time) && days.length > 0 && candidates !== null

  return (
    <Modal
      open
      onClose={onClose}
      title={job ? 'Edit job' : 'Add job'}
      size="md"
      dismissOnBackdrop={false}
      footer={(
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" loading={saving} disabled={!canSave} onClick={save}>Save job</Button>
        </>
      )}
    >
      <div className="flex flex-col gap-4">
        <ErrorLine>{error || loadError}</ErrorLine>

        <div className="flex flex-col gap-1">
          <label className={labelClass}>
            What
            <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value)}>
              {kinds.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
            </select>
          </label>
          {description && <p className={hintClass}>{description}</p>}
        </div>

        <div className="flex flex-col gap-1">
          <label className={`${labelClass} max-w-[10rem]`}>
            Time
            <input type="time" className={inputClass} value={time} aria-describedby={`${uid}-time-hint`} onChange={(e) => setTime(e.target.value)} />
          </label>
          <p id={`${uid}-time-hint`} className={hintClass}>On the studio&apos;s own clock.</p>
        </div>

        <fieldset className="flex flex-col gap-1">
          <legend className="text-xs text-un1t-text mb-1">Days</legend>
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {DAY_LABELS.map((label, index) => (
              <label key={label} className="inline-flex items-center gap-1.5 text-sm text-un1t-text">
                <input type="checkbox" className={checkClass} checked={days.includes(index + 1)} onChange={() => setDays((list) => toggled(list, index + 1))} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="flex flex-col gap-1" aria-describedby={`${uid}-people-hint`}>
          <legend className="text-xs text-un1t-text mb-1">Send to</legend>
          <p id={`${uid}-people-hint`} className={hintClass}>People assigned at this studio who hold {holds}.</p>
          {candidates === null && !loadError && <p className="text-xs text-un1t-subtle">Loading the people.</p>}
          {candidates !== null && people.length === 0 && <p className="text-xs text-un1t-subtle">Nobody at this studio holds {holds} yet.</p>}
          {people.length > 0 && candidates !== null && (
            <ul className="mt-1 flex max-h-56 flex-col divide-y divide-un1t-border overflow-y-auto rounded-lg border border-un1t-border">
              {people.map((person) => (
                <li key={person.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-1.5">
                  <label className="inline-flex items-center gap-2 text-sm text-un1t-text">
                    <input type="checkbox" className={checkClass} checked={picked.includes(person.id)} onChange={() => setPicked((list) => toggled(list, person.id))} />
                    {person.full_name || 'Unnamed person'}
                  </label>
                  {!person.qualifies && <span className="text-xs text-amber-700">No longer qualifies, will be skipped</span>}
                </li>
              ))}
            </ul>
          )}
        </fieldset>

        <label className="inline-flex items-center gap-2 text-sm text-un1t-text">
          <input type="checkbox" className={checkClass} checked={sendWhenEmpty} onChange={() => setSendWhenEmpty((on) => !on)} />
          Also send when there is nobody to flag
        </label>
      </div>
    </Modal>
  )
}
