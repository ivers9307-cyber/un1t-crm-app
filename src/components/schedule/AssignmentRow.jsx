'use client'

import { useCallback, useState } from 'react'
import { AlertCircle, ArrowLeftRight, Check, Clock, Pencil, Repeat, X } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { formatTime12h as formatTime } from '@/lib/schedule-overlap'
import { ROW_ICON, TOUCH } from './rota-styles'

// One coach's row inside BlockDetailModal — shows their effective
// times, lets a manager (or the coach themselves) override the
// times for partial shifts, request a swap, or be removed.
export default function AssignmentRow({ assignment, block, isMe, canEdit, busy, onUnassign, onReplace = null, onSave, onSwapRequest, onEditingChange }) {
  const blockStart = (block.start_time || '').slice(0, 5)
  const blockEnd = (block.end_time || '').slice(0, 5)
  const coachName = assignment.profiles?.full_name || 'this coach'
  const overrideStart = (assignment.start_time_override || '').slice(0, 5)
  const overrideEnd = (assignment.end_time_override || '').slice(0, 5)
  const hasOverride = !!(assignment.start_time_override || assignment.end_time_override)

  const [editing, setEditingState] = useState(false)
  // ROSTER-FIX.6b-7 — every editing flip is reported upward so BlockDetailModal
  // can turn backdrop dismissal off while this row holds unsaved times.
  const setEditing = useCallback((next) => {
    setEditingState(next)
    onEditingChange?.(next)
  }, [onEditingChange])
  const [start, setStart] = useState(overrideStart || blockStart)
  const [end, setEnd] = useState(overrideEnd || blockEnd)
  const [reason, setReason] = useState(assignment.partial_reason || '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  // Effective display times — what payroll will actually compute.
  const effStart = formatTime(assignment.start_time_override || block.start_time)
  const effEnd = formatTime(assignment.end_time_override || block.end_time)

  async function handleSave() {
    setSaving(true)
    setError(null)
    // Treat "same as block default" as inherit (null).
    const payload = {
      start: start && start !== blockStart ? start : null,
      end: end && end !== blockEnd ? end : null,
      reason: reason.trim() || null,
    }
    const result = await onSave(payload)
    setSaving(false)
    if (result?.ok === false) {
      setError(result.error || 'Save failed')
    } else {
      setEditing(false)
    }
  }

  async function handleClear() {
    setSaving(true)
    setError(null)
    const result = await onSave({ start: null, end: null, reason: null })
    setSaving(false)
    if (result?.ok === false) {
      setError(result.error || 'Clear failed')
    } else {
      setStart(blockStart)
      setEnd(blockEnd)
      setReason('')
      setEditing(false)
    }
  }

  return (
    <div className="border-b border-un1t-border py-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold text-un1t-text">
            <span>{assignment.profiles?.full_name || 'Unknown'}</span>
            {isMe && <Tag tone="mint">You</Tag>}
            {hasOverride && <Tag tone="apricot">Adjusted</Tag>}
          </div>
          <div className="mt-0.5 inline-flex flex-wrap items-center gap-x-1.5 text-sm text-un1t-subtle">
            <Clock size={14} aria-hidden="true" />
            {effStart}–{effEnd}
            {hasOverride && (
              <span>(shift is {formatTime(block.start_time)}–{formatTime(block.end_time)})</span>
            )}
          </div>
          {assignment.partial_reason && !editing && (
            <div className="mt-1 text-sm text-un1t-subtle">
              &ldquo;{assignment.partial_reason}&rdquo;
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onSwapRequest && !editing && (
            <Button
              variant="ghost"
              size="icon"
              className={ROW_ICON}
              icon={ArrowLeftRight}
              onClick={onSwapRequest}
              aria-label={`Request a swap for ${coachName}`}
              title="Request swap"
            />
          )}
          {canEdit && !editing && (
            <Button
              variant="secondary"
              size="sm"
              className={TOUCH}
              icon={Pencil}
              onClick={() => setEditing(true)}
              aria-label={`${hasOverride ? 'Edit adjusted times' : 'Adjust actual times'} for ${coachName}`}
              title={hasOverride ? 'Edit adjusted times' : 'Adjust this coach’s actual times'}
            >
              {hasOverride ? 'Edit' : 'Adjust'}
            </Button>
          )}
          {/* REPLACE.1a — hand this coach's shift to another in one action. */}
          {canEdit && !editing && onReplace && (
            <Button
              variant="ghost"
              size="icon"
              className={ROW_ICON}
              icon={Repeat}
              onClick={onReplace}
              disabled={busy}
              aria-label={`Replace ${coachName} with another coach`}
              title="Replace coach"
            />
          )}
          {canEdit && !editing && (
            <Button
              variant="ghost"
              size="icon"
              className={`${ROW_ICON} hover:!text-un1t-danger`}
              icon={X}
              onClick={onUnassign}
              disabled={busy}
              aria-label={`Remove ${coachName} from this shift`}
              title="Remove coach"
            />
          )}
        </div>
      </div>

      {editing && (
        <div className="mt-3 space-y-3 rounded-xl bg-un1t-surface p-4">
          <div className="text-sm text-un1t-subtle">
            Set the actual times this coach worked. Leave them as the shift&apos;s own times
            ({formatTime(block.start_time)}–{formatTime(block.end_time)}) to keep those.
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
            <label htmlFor={`start-${assignment.id}`} className="mb-1 block text-sm font-medium text-un1t-text">Start</label>
            <input
              id={`start-${assignment.id}`}
              type="time"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              className={`w-full ${INPUT}`}
            />
            </div>
            <div>
            <label htmlFor={`end-${assignment.id}`} className="mb-1 block text-sm font-medium text-un1t-text">End</label>
            <input
              id={`end-${assignment.id}`}
              type="time"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              className={`w-full ${INPUT}`}
            />
            </div>
          </div>
          <div>
            <label htmlFor={`reason-${assignment.id}`} className="mb-1 block text-sm font-medium text-un1t-text">Reason (optional)</label>
            <input
              id={`reason-${assignment.id}`}
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={200}
              placeholder="e.g. left early, sick, or covered until 1pm"
              className={`w-full ${INPUT}`}
            />
          </div>
          {error && (
            <div role="alert" className="flex items-start gap-1.5 text-sm font-medium text-tone-rose-ink">
              <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> {error}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Button size="sm" className={TOUCH} icon={Check} onClick={handleSave} disabled={saving}>
                {saving ? 'Saving…' : 'Save'}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className={TOUCH}
                onClick={() => { setEditing(false); setError(null); setStart(overrideStart || blockStart); setEnd(overrideEnd || blockEnd); setReason(assignment.partial_reason || '') }}
                disabled={saving}
              >
                Cancel
              </Button>
            </div>
            {hasOverride && (
              <Button
                variant="ghost"
                size="sm"
                className={TOUCH}
                onClick={handleClear}
                disabled={saving}
                title="Remove the adjusted times and use the shift's own"
              >
                Clear override
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
