'use client'

// CLASS-TIMER PR2 — the segment editor. Build/edit a template's structure:
// segment + round blocks, per-block label/type/seconds, reorder, live total.
// All mutations go through the pure helpers in lib/timer-structure (tested);
// validation + total via the engine. Save POSTs (new) or PUTs (edit).

import { useState } from 'react'
import { Trash2, ChevronUp, ChevronDown, Repeat, Plus } from 'lucide-react'
import { Button, Field, Modal } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { INPUT } from '@/components/field-classes'
import { TIMER_SEGMENT_TYPES, validateStructure, buildTimeline } from '@/lib/class-timer'
import {
  emptyStructure, newSegment, newRound,
  addBlock, removeBlock, moveBlock, updateBlock,
  addRoundSegment, removeRoundSegment, updateRoundSegment,
} from '@/lib/timer-structure'

export default function TimerTemplateEditor({ locationId, initial, onSaved, onCancel }) {
  const [name, setName] = useState(initial?.name || '')
  const [glofoxProgram, setGlofoxProgram] = useState(initial?.glofox_program || '')
  const [structure, setStructure] = useState(
    initial?.structure?.length ? initial.structure : emptyStructure(),
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  const valid = validateStructure(structure)
  const totalSeconds = valid.ok ? Math.round(buildTimeline(structure).totalMs / 1000) : 0
  const canSave = name.trim().length > 0 && valid.ok && !saving

  async function save() {
    setSaving(true); setError(null)
    try {
      const isEdit = !!initial?.id
      const url = isEdit ? `/api/timer/templates/${initial.id}` : '/api/timer/templates'
      const glofox_program = glofoxProgram.trim() || null
      const body = isEdit
        ? { name: name.trim(), structure, glofox_program }
        : { location_id: locationId, name: name.trim(), structure, glofox_program }
      const r = await fetch(url, {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const j = await r.json()
      if (!j.success) throw new Error(j.error || 'Could not save')
      onSaved(j.template)
    } catch (e) { setError(e.message) } finally { setSaving(false) }
  }

  return (
    // A stray press outside never throws the edit away: Close or Cancel does.
    <Modal
      open
      onClose={onCancel}
      dismissOnBackdrop={false}
      size="lg"
      title={initial?.id ? 'Edit timer' : 'New timer'}
      footer={
        <>
          <p className="mr-auto self-center text-sm tabular-nums text-un1t-subtle">Total {fmtClock(totalSeconds * 1000)}</p>
          <Button variant="secondary" className="max-md:h-11" onClick={onCancel}>Cancel</Button>
          <Button className="max-md:h-11" disabled={!canSave} loading={saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field id="timer-name" label="Name">
          {(fp) => <input {...fp} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. DR1VE intervals" className={`${INPUT} w-full`} />}
        </Field>
        <Field id="timer-class" label="Link to a Glofox class (optional)" hint="When a class whose name contains this is live, the timer screens offer to load this timer in one tap.">
          {(fp) => <input {...fp} value={glofoxProgram} onChange={(e) => setGlofoxProgram(e.target.value)} placeholder="e.g. DR1VE" className={`${INPUT} w-full`} />}
        </Field>

        <div className="divide-y divide-un1t-border border-y border-un1t-border">
          {structure.map((block, i) => block.kind === 'round' ? (
            <RoundBlock
              key={i} block={block} index={i} count={structure.length}
              onMove={(dir) => setStructure((s) => moveBlock(s, i, dir))}
              onDelete={() => setStructure((s) => removeBlock(s, i))}
              onCount={(c) => setStructure((s) => updateBlock(s, i, { count: c }))}
              onSeg={(k, patch) => setStructure((s) => updateRoundSegment(s, i, k, patch))}
              onAddSeg={() => setStructure((s) => addRoundSegment(s, i, { label: 'Work', type: 'work', seconds: 30 }))}
              onRemoveSeg={(k) => setStructure((s) => removeRoundSegment(s, i, k))}
            />
          ) : (
            <SegmentRow
              key={i} seg={block} index={i} count={structure.length}
              onMove={(dir) => setStructure((s) => moveBlock(s, i, dir))}
              onDelete={() => setStructure((s) => removeBlock(s, i))}
              onChange={(patch) => setStructure((s) => updateBlock(s, i, patch))}
            />
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" icon={Plus} className="max-md:h-11" onClick={() => setStructure((s) => addBlock(s, newSegment()))}>Segment</Button>
          <Button variant="secondary" size="sm" icon={Repeat} className="max-md:h-11" onClick={() => setStructure((s) => addBlock(s, newRound()))}>Round</Button>
        </div>

        {!valid.ok && <NoteStrip tone="apricot">{valid.error}</NoteStrip>}
        {error && <NoteStrip>{error}</NoteStrip>}
      </div>
    </Modal>
  )
}

const TAP = 'max-md:h-11 max-md:w-11'

function SegmentRow({ seg, index, count, onMove, onDelete, onChange }) {
  return (
    <div className="flex flex-wrap items-center gap-2 py-3">
      <SegmentFields seg={seg} onChange={onChange} />
      <MoveDelete index={index} count={count} onMove={onMove} onDelete={onDelete} canDelete={count > 1} />
    </div>
  )
}

function SegmentFields({ seg, onChange }) {
  return (
    <>
      <input value={seg.label} onChange={(e) => onChange({ label: e.target.value })} aria-label="Segment name" className={`${INPUT} min-w-0 flex-1 max-sm:basis-full`} />
      <TypeSelect value={seg.type} onChange={(t) => onChange({ type: t })} />
      <SecondsInput value={seg.seconds} onChange={(n) => onChange({ seconds: n })} />
    </>
  )
}

function RoundBlock({ block, index, count, onMove, onDelete, onCount, onSeg, onAddSeg, onRemoveSeg }) {
  return (
    <div className="py-3">
      <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-un1t-text">
        <Repeat size={16} aria-hidden="true" />
        Repeat
        <input
          type="number" min={1} max={99} value={block.count}
          onChange={(e) => onCount(clampInt(e.target.value, 1, 99))}
          aria-label="Number of rounds"
          className={`${INPUT} w-20 tabular-nums`}
        />
        times
        <div className="ml-auto">
          <MoveDelete index={index} count={count} onMove={onMove} onDelete={onDelete} canDelete />
        </div>
      </div>
      <div className="ml-2 mt-2 space-y-2 border-l-2 border-un1t-border pl-3">
        {block.segments.map((s, k) => (
          <div key={k} className="flex flex-wrap items-center gap-2">
            <SegmentFields seg={s} onChange={(patch) => onSeg(k, patch)} />
            <Button variant="ghost" size="icon" icon={Trash2} className={TAP} onClick={() => onRemoveSeg(k)} disabled={block.segments.length <= 1} aria-label="Remove segment" />
          </div>
        ))}
        <Button variant="ghost" size="sm" icon={Plus} className="max-md:h-11" onClick={onAddSeg}>Add segment</Button>
      </div>
    </div>
  )
}

function TypeSelect({ value, onChange }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Type" className={`${INPUT} capitalize`}>
      {TIMER_SEGMENT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
    </select>
  )
}

function SecondsInput({ value, onChange }) {
  return (
    <div className="flex items-center gap-1">
      <input
        type="number" min={1} max={3600} value={value}
        onChange={(e) => onChange(clampInt(e.target.value, 1, 3600))}
        aria-label="Seconds"
        className={`${INPUT} w-20 tabular-nums`}
      />
      <span className="text-sm text-un1t-subtle">sec</span>
    </div>
  )
}

function MoveDelete({ index, count, onMove, onDelete, canDelete }) {
  return (
    <div className="flex items-center">
      <Button variant="ghost" size="icon" icon={ChevronUp} className={TAP} onClick={() => onMove('up')} disabled={index === 0} aria-label="Move up" />
      <Button variant="ghost" size="icon" icon={ChevronDown} className={TAP} onClick={() => onMove('down')} disabled={index === count - 1} aria-label="Move down" />
      <Button variant="ghost" size="icon" icon={Trash2} className={TAP} onClick={onDelete} disabled={!canDelete} aria-label="Delete block" />
    </div>
  )
}

function clampInt(raw, min, max) {
  const n = parseInt(raw, 10)
  if (!Number.isFinite(n)) return min
  return Math.max(min, Math.min(max, n))
}

function fmtClock(ms) {
  const total = Math.max(0, Math.round(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}
