'use client'

// PAGES.1 — the small input helpers of the landing page editor, shared by
// LandingPageSettingsForm and the studio offer rows. Presentational only.
// A Field's label is tied to the Input, Textarea or Select inside it;
// `ariaLabel` names a control on its own.

import { createContext, useContext, useId } from 'react'
import { INPUT } from '@/components/field-classes'

const FieldId = createContext(undefined)

/** Help under a control, or under a group's heading. */
export const HINT = 'text-sm text-un1t-subtle'

/** The heading of one group in the editor. */
export const GROUP_HEADING = 'text-base font-semibold text-un1t-text green:text-lg green:font-bold'

/** One group in the editor. */
export const GROUP = 'space-y-4 rounded-xl border border-un1t-border bg-un1t-bg p-4 green:rounded-[16px]'

/** One repeated item inside a section: a pillar, a video, a stat. */
export const ITEM = 'space-y-3 rounded-lg bg-un1t-surface p-3'

export const TICK = 'h-5 w-5 shrink-0 accent-un1t-accent'

/** A small button that is a full 44px target on a phone. */
export const TOUCH = 'max-md:h-11'

/** A square button holding one icon. */
export const SQUARE = 'max-md:h-11 max-md:w-11'

export function Field({ label, hint, children }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-un1t-text">{label}</label>
      <FieldId.Provider value={id}>{children}</FieldId.Provider>
      {hint && <p className={`mt-1 ${HINT}`}>{hint}</p>}
    </div>
  )
}

/** Several controls under one Field: their ids are their own, not the Field's. */
export function FieldGroup({ children }) {
  return <FieldId.Provider value={undefined}>{children}</FieldId.Provider>
}

export function Input({ value, onChange, maxLength, placeholder, ariaLabel }) {
  const id = useContext(FieldId)
  return (
    <input
      id={id}
      type="text"
      value={value || ''}
      onChange={(e) => onChange(e.target.value)}
      maxLength={maxLength}
      placeholder={placeholder}
      aria-label={ariaLabel}
      className={`${INPUT} w-full`}
    />
  )
}

export function Textarea({ value, onChange, maxLength, rows, placeholder, ariaLabel }) {
  const id = useContext(FieldId)
  return (
    <textarea
      id={id}
      value={value || ''}
      onChange={(e) => onChange(e.target.value)}
      maxLength={maxLength}
      rows={rows || 2}
      placeholder={placeholder}
      aria-label={ariaLabel}
      className={`${INPUT} w-full resize-y`}
    />
  )
}

/** Takes a native select's own props. */
export function Select({ children, ...rest }) {
  const id = useContext(FieldId)
  return <select id={id} className={`${INPUT} w-full`} {...rest}>{children}</select>
}
