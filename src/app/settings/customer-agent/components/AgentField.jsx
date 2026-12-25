'use client'

// MIASETTINGS.1c — one plain Mia setting, drawn from its registry entry
// (fields.js): text, textarea, number, select or checkbox. Both editors pass
// the entry fieldsFor resolved for their scope, so the label, help, limits
// and placeholder are the registry's. Custom editors (kind 'custom') are not
// drawn here.
//
// The value handed to onChange(path, value) is what the hand-written inputs
// handed the editor, so buildSavePayload sees the same thing:
//   text, textarea  the raw string typed (the payload trims)
//   number          '' -> null, else Number (0 kept)
//   select          '' -> null, else the option's value
//   checkbox        a switch: a boolean; checkedByDefault reads anything but false as on
//
// `tag` is the source tag beside the label (an inheritable field). Without
// one the label sits straight in the field's block, as a studio-only field's
// always did. `placeholder` overrides the entry's (an inherited number).

import { useId } from 'react'
import { SwitchRow } from '@/components/staff-form/parts'
import { FIELD_LABEL, FULL, HINT } from './look'

const resolve = (v, ctx) => (typeof v === 'function' ? v(ctx || {}) : v)

function checkedOf(field, value) {
  return field.checkedByDefault ? value !== false : !!value
}

// A select shows a value it lists; anything else shows the first option (the
// booking mode showed 'auto' for anything but 'draft').
function selectValue(field, value) {
  const options = field.options || []
  const v = value == null ? '' : String(value)
  if (options.some(([o]) => o === v)) return v
  return options.length ? options[0][0] : ''
}

export default function AgentField({
  field, ctx, value, onChange, tag, disabled, error, placeholder: placeholderOverride, className,
}) {
  const id = useId()
  const path = field.paths?.[0] ?? field.id
  const label = resolve(field.label, ctx)
  const placeholder = placeholderOverride ?? resolve(field.placeholder, ctx)
  const help = field.help
  const errorId = `${id}-error`
  const invalid = error ? 'true' : undefined

  if (field.kind === 'checkbox') {
    return (
      <div className={className}>
        <SwitchRow label={label} hint={help} tag={tag} disabled={disabled}
          checked={checkedOf(field, value)} onChange={(on) => onChange(path, on)} />
      </div>
    )
  }

  const common = {
    id, className: FULL, disabled, placeholder,
    'aria-invalid': invalid, 'aria-describedby': error ? errorId : undefined,
  }
  let control
  if (field.kind === 'textarea') {
    control = (
      <textarea {...common} rows={field.rows ?? 2} maxLength={field.maxLength}
        value={value ?? ''} onChange={(e) => onChange(path, e.target.value)} />
    )
  } else if (field.kind === 'number') {
    control = (
      <input {...common} type="number" min={field.min} max={field.max} step={field.step}
        value={value ?? ''}
        onChange={(e) => onChange(path, e.target.value === '' ? null : Number(e.target.value))} />
    )
  } else if (field.kind === 'select') {
    control = (
      <select {...common} value={selectValue(field, value)} onChange={(e) => onChange(path, e.target.value || null)}>
        {(field.options || []).map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    )
  } else {
    control = (
      <input {...common} type={field.inputType || undefined} maxLength={field.maxLength}
        value={value || ''} onChange={(e) => onChange(path, e.target.value)} />
    )
  }

  const labelEl = (
    <label htmlFor={id} className={`${FIELD_LABEL}${tag === undefined ? ' mb-1' : ''}`}>{label}</label>
  )
  return (
    <div className={className}>
      {tag === undefined
        ? labelEl
        : <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2">{labelEl}{tag}</div>}
      {control}
      {error && <p id={errorId} className="mt-1 text-sm text-un1t-danger" role="alert">{error}</p>}
      {help && <p className={`mt-1 ${HINT}`}>{help}</p>}
    </div>
  )
}
