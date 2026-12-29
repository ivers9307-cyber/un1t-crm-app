'use client'
// The controls every group of the staff form is built from.
import { useId } from 'react'
import clsx from 'clsx'
import { ChevronDown } from 'lucide-react'
import { Field } from '@/components/ui'
import { INPUT, chipClasses } from '../field-classes'

export const FULL = `${INPUT} w-full`
export const HINT = 'text-sm text-un1t-subtle'
/** A small button here is a full finger tall on a phone. */
export const TOUCH = 'max-md:min-h-[44px]'
/** The same for a grey button, which would vanish on a group's grey in the green look. */
export const ON_CARD = `${TOUCH} green:!bg-un1t-bg green:hover:!bg-un1t-control-hover`
/** A quiet box for a worked-out figure or something to know. */
export const NOTE_BOX = 'rounded-lg bg-un1t-control px-3 py-2 text-sm text-un1t-subtle'
export const WARN_BOX = 'rounded-lg bg-tone-apricot px-3 py-2 text-sm text-tone-apricot-ink'

/** Label, control and help line; every other prop goes to the control. */
export function TextField({ id, label, hint, required, ...rest }) {
  return (
    <Field id={id} label={label} hint={hint} required={required}>
      {(p) => <input type="text" {...p} {...rest} required={required} className={FULL} />}
    </Field>
  )
}

/**
 * One on/off setting. It says On or Off in words, so the colour of the switch
 * is never the only sign. `name` is what a screen reader hears when the label
 * alone is not enough (the same words appear for the web and the phone).
 */
export function SwitchRow({ label, name, hint, warning, tag, checked, onChange, disabled = false, title, indent = false }) {
  const id = useId()
  return (
    <div className={clsx('flex items-start justify-between gap-3 py-1', indent && 'pl-4')}>
      <div className="min-w-0 py-2 md:py-1.5">
        <label htmlFor={id} className="mr-2 cursor-pointer text-sm font-medium text-un1t-text green:text-[15px]">{label}</label>
        {tag && <span className="inline-block align-middle">{tag}</span>}
        {hint && <p className={`mt-0.5 ${HINT}`}>{hint}</p>}
        {warning && <p className="mt-0.5 text-sm text-tone-apricot-ink">{warning}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <span aria-hidden="true" className={clsx('w-7 text-right text-sm', checked ? 'font-semibold text-un1t-text' : 'text-un1t-subtle')}>
          {checked ? 'On' : 'Off'}
        </span>
        <button
          type="button"
          role="switch"
          id={id}
          aria-checked={!!checked}
          aria-label={name || label}
          title={title}
          disabled={disabled}
          onClick={() => onChange(!checked)}
          className={clsx(
            'flex h-11 w-12 items-center justify-end rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent disabled:cursor-not-allowed md:h-9',
            disabled && !checked && 'opacity-50',
          )}
        >
          <span className={clsx('block h-6 w-11 rounded-full p-0.5 transition-colors', checked ? 'bg-un1t-accent' : 'bg-un1t-muted')}>
            <span className={clsx('block h-5 w-5 rounded-full bg-un1t-bg transition-transform', checked && 'translate-x-5')} />
          </span>
        </button>
      </div>
    </div>
  )
}

/** A closed list: what it is, what is picked now, and the list once opened. */
export function PickerBox({ label, current, open, onToggle, help, children }) {
  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-lg border border-un1t-border bg-un1t-bg px-3 py-2 text-left text-sm hover:border-un1t-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-un1t-accent green:rounded-[10px] green:border-un1t-muted/70"
      >
        <span className="min-w-0">
          <span className="block font-medium text-un1t-text green:text-[15px]">{label}</span>
          <span className="block break-words text-un1t-subtle">{current}</span>
        </span>
        <ChevronDown size={16} className={clsx('shrink-0 text-un1t-subtle transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open && <div className="rounded-lg border border-un1t-border bg-un1t-bg p-2">{children}</div>}
      {help && <p className={HINT}>{help}</p>}
    </div>
  )
}

/** One line of a PickerBox list. `ticked` adds a tick box; `on` marks the pick. */
export function PickerOption({ on, ticked, note, onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={!!on}
      className={clsx(
        'flex min-h-[44px] w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm text-un1t-text hover:bg-un1t-surface md:min-h-[36px]',
        on && 'bg-un1t-selected font-semibold',
      )}
    >
      {ticked && (
        <span aria-hidden="true" className={clsx('grid h-5 w-5 shrink-0 place-items-center rounded border text-xs', on ? 'border-un1t-accent bg-un1t-accent text-un1t-bg' : 'border-un1t-muted')}>
          {on ? '✓' : ''}
        </span>
      )}
      <span className="min-w-0 flex-1 break-words">
        {children}
        {note && <span className="block font-normal text-un1t-subtle">{note}</span>}
      </span>
    </button>
  )
}

/** Words about a PickerBox list that is loading, empty or did not load. */
export function PickerNote({ bad = false, children }) {
  return <p role={bad ? 'alert' : undefined} className={clsx('px-2 py-1.5 text-sm', bad ? 'text-un1t-danger' : 'text-un1t-subtle')}>{children}</p>
}

/** One pick out of a few, as pills. */
export function Pills({ id, label, options, value, onPick }) {
  return (
    <>
      <p id={id} className="mb-1.5 text-sm font-medium text-un1t-text green:text-[15px] green:font-semibold">{label}</p>
      <div role="group" aria-labelledby={id} className="flex flex-wrap gap-2">
        {options.map(opt => (
          <button
            key={opt.value}
            type="button"
            aria-pressed={value === opt.value}
            onClick={() => onPick(opt.value)}
            className={chipClasses(value === opt.value)}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </>
  )
}
