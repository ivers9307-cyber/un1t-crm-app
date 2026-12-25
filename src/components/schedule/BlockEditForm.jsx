'use client'
// BLOCKEDIT.1 — the manager's editor for ONE shift inside BlockDetailModal:
// start/end, min/max coaches, and the briefing its coaches read.
//
// Sends ONLY the fields the manager changed (D9: a field nobody touched is
// never overwritten from a stale form). The server owns every rule
// (src/lib/block-edit.js); this form shows its refusal inline. A max below the
// coaches already on the shift is a 409 the manager may override, the same
// "are you sure" the assign flow gives for a full shift.

import { useState } from 'react'
import { BRIEFING_MAX_LENGTH } from '@shared/shift-briefing'
import { isAdminShift } from '@shared/shift-kind'
import { clashAnywayText } from '@shared/studio-travel'
import { Button } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { TOUCH } from './rota-styles'
import { useConfirm, anywayQuestion } from './useConfirm'

const hhmm = (t) => String(t || '').slice(0, 5)
const inputCls = `mt-1 w-full ${INPUT}`
const labelCls = 'block text-sm font-medium text-un1t-text'

export default function BlockEditForm({ block, onSave, onDone }) {
  // Second review 1 — the values this form OPENED with, captured ONCE. The
  // calendar reloads (after a save, or any refresh) and hands a new `block`;
  // judging "changed" against the live prop sent an untouched field back as a
  // change, with `expected` = the NEW values, silently undoing another
  // manager's edit.
  const [initial] = useState(() => ({
    admin: isAdminShift(block),
    start: hhmm(block.start_time),
    end: hhmm(block.end_time),
    min: String(block.min_coaches ?? 0),
    max: String(block.max_coaches ?? 1),
    minRaw: block.min_coaches ?? 0,
    maxRaw: block.max_coaches ?? 1,
    briefing: block.briefing || '',
  }))
  const admin = initial.admin
  const [start, setStart] = useState(initial.start)
  const [end, setEnd] = useState(initial.end)
  const [min, setMin] = useState(initial.min)
  const [max, setMax] = useState(initial.max)
  const [briefing, setBriefing] = useState(initial.briefing)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const { ask, dialog: confirmDialog } = useConfirm()
  // Review fix 4 — saved, but someone now overlaps another of their shifts.
  const [overlaps, setOverlaps] = useState(null)

  function changedFields() {
    const out = {}
    if (start !== initial.start) out.start_time = start
    if (end !== initial.end) out.end_time = end
    if (!admin && min !== initial.min) out.min_coaches = Number(min)
    if (max !== initial.max) out.max_coaches = Number(max)
    if (briefing.trim() !== initial.briefing.trim()) out.briefing = briefing.trim() === '' ? null : briefing
    if (Object.keys(out).length === 0) return out
    // Review fix 2 — the values this form opened with. The server refuses the
    // save (409 block_changed) if the shift changed since.
    out.expected = {
      start_time: initial.start,
      end_time: initial.end,
      min_coaches: initial.minRaw,
      max_coaches: initial.maxRaw,
    }
    return out
  }

  async function send(payload) {
    setSaving(true)
    setError(null)
    const result = await onSave(payload)
    setSaving(false)
    if (result?.ok) {
      if (result.overlaps?.length > 0) { setOverlaps(result.overlaps); return }
      onDone()
      return
    }
    // Review nit — a past shift's hours are paid hours: ask, then resend.
    if (result?.code === 'past_shift' && !payload.confirm_past) {
      if (await ask({ title: 'Change its hours anyway?', text: 'This shift is in the past. Paid hours will change.', confirmLabel: 'Change hours' })) {
        await send({ ...payload, confirm_past: true })
      }
      return
    }
    // CROSSGAP.1 — the new hours put a coach on two shifts at once, or too
    // close to a class at the other studio: ask in the server's sentences.
    if (result?.code === 'shift_clash' && !payload.confirm_clashes) {
      if (await ask(anywayQuestion(clashAnywayText([result.error], 'Save'), 'Save'))) {
        await send({ ...payload, confirm_clashes: true })
      }
      return
    }
    if (result?.code === 'below_assigned' && !payload.allow_below_assigned) {
      if (await ask({ title: 'Save anyway?', text: `${result.error}\n\nNobody is removed from the shift.`, confirmLabel: 'Save anyway' })) {
        await send({ ...payload, allow_below_assigned: true })
      }
      return
    }
    setError(result?.error || 'Could not save this shift')
  }

  async function handleSubmit(e) {
    e.preventDefault()
    const payload = changedFields()
    if (Object.keys(payload).length === 0) { onDone(); return }
    await send(payload)
  }

  if (overlaps) {
    return (
      <div className="mb-4 space-y-3 rounded-xl bg-tone-apricot p-4">
        <div role="status" className="text-sm text-tone-apricot-ink">
          <p className="font-semibold">Saved. Check these coaches: they are now on two shifts at once.</p>
          <ul className="mt-1 list-disc pl-4">
            {overlaps.map((o, i) => <li key={`${o.profile_id}-${i}`}>{o.message}</li>)}
          </ul>
        </div>
        <div className="flex justify-end">
          <Button variant="secondary" size="sm" className={TOUCH} onClick={onDone}>Done</Button>
        </div>
      </div>
    )
  }

  return (
    <>
    {confirmDialog}
    <form aria-label="Edit shift" onSubmit={handleSubmit} className="mb-4 space-y-3 rounded-xl bg-un1t-surface p-4">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelCls} htmlFor="block-edit-start">Start</label>
          <input id="block-edit-start" type="time" required value={start} onChange={(e) => setStart(e.target.value)} className={inputCls} />
        </div>
        <div>
          <label className={labelCls} htmlFor="block-edit-end">End</label>
          <input id="block-edit-end" type="time" required value={end} onChange={(e) => setEnd(e.target.value)} className={inputCls} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {admin ? (
          <p className="self-end text-sm text-un1t-subtle">Admin shifts have no minimum.</p>
        ) : (
          <div>
            <label className={labelCls} htmlFor="block-edit-min">Minimum coaches</label>
            <input id="block-edit-min" type="number" min={0} max={50} value={min} onChange={(e) => setMin(e.target.value)} className={inputCls} />
          </div>
        )}
        <div>
          <label className={labelCls} htmlFor="block-edit-max">Maximum coaches</label>
          <input id="block-edit-max" type="number" min={1} max={50} value={max} onChange={(e) => setMax(e.target.value)} className={inputCls} />
        </div>
      </div>
      <div>
        <label className={labelCls} htmlFor="block-edit-briefing">Briefing for the coaches</label>
        <textarea
          id="block-edit-briefing"
          rows={3}
          maxLength={BRIEFING_MAX_LENGTH}
          value={briefing}
          onChange={(e) => setBriefing(e.target.value)}
          className={inputCls}
        />
      </div>
      <div className="flex items-center justify-between text-xs text-un1t-subtle">
        <span>Every coach on this shift can read this.</span>
        <span>{briefing.length}/{BRIEFING_MAX_LENGTH}</span>
      </div>
      {error && <p role="alert" className="text-sm font-medium text-tone-rose-ink">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" className={TOUCH} onClick={onDone} disabled={saving}>Cancel</Button>
        <Button type="submit" size="sm" className={TOUCH} disabled={saving}>{saving ? 'Saving…' : 'Save shift'}</Button>
      </div>
    </form>
    </>
  )
}
