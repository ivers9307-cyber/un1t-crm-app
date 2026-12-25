'use client'
// A field that reads as its value: press to edit, Enter or leaving it saves.
import { useId, useState } from 'react'
import { INPUT } from '@/components/field-classes'

const LABEL = 'mb-1 block text-sm text-un1t-subtle'

export function ReadField({ label, value, hint, show = String }) {
  const none = value == null || value === ''
  return (
    <div className="min-w-0">
      <div className={LABEL}>{label}</div>
      <div className="flex min-h-[38px] items-center whitespace-pre-line break-words text-sm text-un1t-text green:min-h-[44px] green:text-[15px]">
        {none ? <span className="text-un1t-subtle">Not set</span> : show(value)}
      </div>
      {hint && <div className="text-sm text-un1t-subtle">{hint}</div>}
    </div>
  )
}

export default function InlineField({ label, value, onSave, type = 'text', step, multiline, disabled, readOnly, show = String }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value ?? '')
  const id = useId()
  if (readOnly) return <ReadField label={label} value={value} show={show} />

  function start() {
    if (disabled) return
    setDraft(value ?? '')
    setEditing(true)
  }
  async function commit() {
    setEditing(false)
    const next = draft === '' ? null : draft
    if (next !== (value ?? null)) await onSave(next)
  }

  if (editing) {
    const box = { id, autoFocus: true, value: draft, onChange: (e) => setDraft(e.target.value), onBlur: commit, className: `${INPUT} w-full` }
    return (
      <div className="min-w-0">
        <label htmlFor={id} className={LABEL}>{label}</label>
        {multiline
          ? <textarea {...box} rows={3} />
          : <input {...box} type={type} step={step} onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur() }} />}
      </div>
    )
  }
  const none = value == null || value === ''
  return (
    <button type="button" onClick={start} disabled={disabled} className="group block w-full min-w-0 text-left focus-visible:outline-none">
      <span className={LABEL}>{label}</span>
      <span className={`${INPUT} flex min-h-[38px] w-full items-center whitespace-pre-line break-words group-hover:border-un1t-accent group-focus-visible:border-un1t-accent group-focus-visible:ring-2 group-focus-visible:ring-un1t-accent/25`}>
        {none ? <span className="text-un1t-subtle">Add</span> : <span className="min-w-0 break-words">{show(value)}</span>}
      </span>
    </button>
  )
}
