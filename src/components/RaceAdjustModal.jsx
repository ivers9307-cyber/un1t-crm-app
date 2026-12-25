'use client'

// RaceAdjustModal — operator's manual override surface for a single
// race registration. Combines the three actions Richard called out:
//
//   1. Edit times — adjust race_started_at and/or race_finished_at
//      via datetime-local inputs prefilled with current values.
//      Setting the finish to empty = un-finish (clears finished_at,
//      keeps started_at — team goes back into "On Course" on the
//      next polling tick).
//   2. Add penalty — append a row to race_penalties (mig 124) with
//      signed seconds + reason. Multiple penalties supported per
//      Richard's spec; UI lists them with delete buttons (item 3).
//   3. Manage penalties — list + delete existing penalties for
//      operator undo. Delete is hard (no soft-delete) — the audit
//      trail is the row's existence.
//
// One modal for all three so the operator has a single "fix this
// team's data" surface instead of three separate buttons. Race-
// only by design (matches E7 of events expansion) — race-day
// timing semantics don't apply to workshops/seminars/etc., and
// the API enforces this.
//
// Props:
//   open: boolean
//   registration: { id, race_started_at, race_finished_at, penalties[] }
//                 — penalties[] embedded by /api/events/[id]/control-board
//                   in mig 124's API extension
//   teamName: string — display label
//   onClose: () => void
//   onChanged: () => void — caller refetches the board after save

import { useEffect, useState } from 'react'
import { Trash2, Plus } from 'lucide-react'
import { Button, Modal } from '@/components/ui'
import NoteStrip from './NoteStrip'
import { INPUT, TEXT_LINK } from './field-classes'

// Convert ISO timestamp to the local datetime-local input format
// (YYYY-MM-DDTHH:MM:SS, no zone). Empty string for null.
function isoToLocalInput(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

// And back. Empty input string -> null (the "un-finish" /
// "clear start" path). A valid local-time input gets parsed in the
// browser's tz then serialised as ISO UTC for the wire.
function localInputToIso(local) {
  if (!local || !local.trim()) return null
  const d = new Date(local)
  if (Number.isNaN(d.getTime())) return null
  return d.toISOString()
}

export default function RaceAdjustModal({ open, registration, teamName, onClose, onChanged }) {
  const [startInput,  setStartInput]  = useState('')
  const [finishInput, setFinishInput] = useState('')
  const [penaltySeconds, setPenaltySeconds] = useState('')
  const [penaltyReason,  setPenaltyReason]  = useState('')

  const [savingTimes, setSavingTimes] = useState(false)
  const [addingPen,   setAddingPen]   = useState(false)
  const [deletingId,  setDeletingId]  = useState(null)
  const [error, setError] = useState(null)

  // Re-prefill whenever the modal re-opens or the underlying
  // registration changes (board polling refresh). Avoids stale
  // values if the operator opens, the polling tick lands an
  // updated row, then the operator hits Save.
  useEffect(() => {
    if (!open) return
    setStartInput(isoToLocalInput(registration?.race_started_at))
    setFinishInput(isoToLocalInput(registration?.race_finished_at))
    setPenaltySeconds('')
    setPenaltyReason('')
    setError(null)
  }, [open, registration?.id, registration?.race_started_at, registration?.race_finished_at])

  if (!open) return null

  const penalties = Array.isArray(registration?.penalties) ? registration.penalties : []

  async function handleSaveTimes() {
    setError(null)
    setSavingTimes(true)
    try {
      const body = {
        started_at:  localInputToIso(startInput),
        finished_at: localInputToIso(finishInput),
      }
      const r = await fetch(`/api/registrations/${registration.id}/race-edit`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) throw new Error(j.error || `Save failed (${r.status})`)
      onChanged?.()
    } catch (e) {
      setError(`Times: ${e.message || 'failed'}`)
    } finally {
      setSavingTimes(false)
    }
  }

  async function handleAddPenalty() {
    setError(null)
    const sec = Number(penaltySeconds)
    if (!Number.isFinite(sec) || sec === 0) {
      setError('Penalty: enter a non-zero seconds value (positive penalty, negative credit).')
      return
    }
    if (!penaltyReason.trim()) {
      setError('Penalty: a reason is required.')
      return
    }
    setAddingPen(true)
    try {
      const r = await fetch(`/api/registrations/${registration.id}/penalties`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seconds: Math.round(sec), reason: penaltyReason.trim() }),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) throw new Error(j.error || `Add failed (${r.status})`)
      setPenaltySeconds('')
      setPenaltyReason('')
      onChanged?.()
    } catch (e) {
      setError(`Penalty: ${e.message || 'failed'}`)
    } finally {
      setAddingPen(false)
    }
  }

  async function handleDeletePenalty(penaltyId) {
    setError(null)
    setDeletingId(penaltyId)
    try {
      const r = await fetch(`/api/registrations/${registration.id}/penalties/${penaltyId}`, { method: 'DELETE' })
      const j = await r.json()
      if (!r.ok || j.success === false) throw new Error(j.error || `Delete failed (${r.status})`)
      onChanged?.()
    } catch (e) {
      setError(`Delete: ${e.message || 'failed'}`)
    } finally {
      setDeletingId(null)
    }
  }

  const canUnFinish = !!registration?.race_finished_at
  function clearFinish() {
    setFinishInput('')
  }

  return (
    <Modal open onClose={onClose} title={teamName ? `Adjust ${teamName}` : 'Adjust this team'} size="md">
      <div className="space-y-6">
        {error && <NoteStrip>{error}</NoteStrip>}

        <section className="space-y-4">
          <h3 className="text-base font-semibold text-un1t-text">Times</h3>
          <div>
            <label htmlFor="race-started-at" className="mb-1 block text-sm font-medium text-un1t-text">Race started at</label>
            <input id="race-started-at" type="datetime-local" step="1" value={startInput} onChange={(e) => setStartInput(e.target.value)} className={`${INPUT} w-full`} />
            <p className="mt-1 text-sm text-un1t-subtle">Leave empty to clear it, the same as Reset.</p>
          </div>
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-x-3">
              <label htmlFor="race-finished-at" className="text-sm font-medium text-un1t-text">Race finished at</label>
              {canUnFinish && (
                <button
                  type="button"
                  onClick={clearFinish}
                  className={`${TEXT_LINK} min-h-[44px] text-sm`}
                  title="Un-finish: put this team back on course"
                >
                  Clear (un-finish)
                </button>
              )}
            </div>
            <input id="race-finished-at" type="datetime-local" step="1" value={finishInput} onChange={(e) => setFinishInput(e.target.value)} className={`${INPUT} w-full`} />
            <p className="mt-1 text-sm text-un1t-subtle">Leave empty and keep the start to put the team back on course.</p>
          </div>
          <Button className="w-full max-md:h-11" onClick={handleSaveTimes} loading={savingTimes}>{savingTimes ? 'Saving…' : 'Save times'}</Button>
        </section>

        <section className="space-y-3 border-t border-un1t-border pt-5">
          <h3 className="text-base font-semibold text-un1t-text">Penalties</h3>
          {penalties.length === 0 ? (
            <p className="text-sm text-un1t-subtle">No penalties applied.</p>
          ) : (
            <ul className="divide-y divide-un1t-border border-y border-un1t-border">
              {penalties.map((p) => (
                <li key={p.id} className="flex items-center gap-3 py-1 text-sm">
                  <span className={`min-w-[55px] font-semibold tabular-nums ${p.seconds > 0 ? 'text-tone-apricot-ink' : 'text-tone-mint-ink'}`}>
                    {p.seconds > 0 ? '+' : ''}{p.seconds}s
                  </span>
                  <span className="min-w-0 flex-1 break-words text-un1t-text">{p.reason}</span>
                  <Button variant="ghost" size="icon" icon={Trash2} className="!h-11 !w-11 shrink-0" onClick={() => handleDeletePenalty(p.id)} loading={deletingId === p.id} title="Remove penalty" aria-label={`Remove penalty: ${p.reason}`} />
                </li>
              ))}
            </ul>
          )}
          <div className="grid gap-2 sm:grid-cols-[100px_1fr_auto]">
            <input
              type="number"
              step="1"
              min="-7200"
              max="7200"
              placeholder="+30"
              aria-label="Seconds"
              value={penaltySeconds}
              onChange={(e) => setPenaltySeconds(e.target.value)}
              title="Seconds: positive is a penalty, negative is a credit"
              className={`${INPUT} tabular-nums`}
            />
            <input
              type="text"
              placeholder="Reason (e.g. missed 5 reps)"
              aria-label="Reason"
              value={penaltyReason}
              onChange={(e) => setPenaltyReason(e.target.value)}
              maxLength={500}
              className={INPUT}
            />
            <Button variant="secondary" icon={Plus} className="max-md:h-11" onClick={handleAddPenalty} loading={addingPen}>Add</Button>
          </div>
          <p className="text-sm text-un1t-subtle">Positive seconds add to the time (a penalty); negative seconds take away (a credit). A reason is required.</p>
        </section>
      </div>
    </Modal>
  )
}
