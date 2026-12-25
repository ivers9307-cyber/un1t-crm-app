import clsx from 'clsx'
import { Field } from '@/components/ui'
import { INPUT } from '../field-classes'

// The controls every section of the event form is built from.

export const FULL = `${INPUT} w-full`
export const HINT = 'text-sm text-un1t-subtle'
export const MONEY = `${INPUT} w-full sm:w-44`

/** Label, control and help line. `as` picks input, textarea or select; every
 *  other prop goes to the control, `required` included. */
export function FormField({ id, label, hint, required, as: Control = 'input', className = FULL, wrapClassName, ...rest }) {
  return (
    <Field id={id} label={label} hint={hint} required={required} className={wrapClassName}>
      {(p) => <Control {...(Control === 'input' ? { type: 'text' } : {})} {...p} {...rest} required={required} className={className} />}
    </Field>
  )
}

/** One on/off setting: its words on the left, the switch on the right. */
export function SwitchRow({ id, label, name, hint, checked, onChange }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <div className="text-sm font-medium text-un1t-text green:text-[15px] green:font-semibold">{label}</div>
        {hint && <p className={`mt-0.5 ${HINT}`}>{hint}</p>}
      </div>
      <button
        type="button"
        role="switch"
        id={id}
        aria-checked={checked}
        aria-label={name || label}
        onClick={() => onChange(!checked)}
        className="-my-2 flex h-11 w-12 shrink-0 items-center justify-end rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent"
      >
        <span className={clsx('block h-6 w-11 rounded-full p-0.5 transition-colors', checked ? 'bg-un1t-accent' : 'bg-un1t-muted')}>
          <span className={clsx('block h-5 w-5 rounded-full bg-un1t-bg transition-transform', checked && 'translate-x-5')} />
        </span>
      </button>
    </div>
  )
}

/** A tick box with its words, tall enough to press on a phone. */
export function CheckRow({ label, ...input }) {
  return (
    <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-sm text-un1t-text md:min-h-0">
      <input type="checkbox" {...input} className="h-5 w-5 shrink-0 accent-un1t-accent" />
      <span>{label}</span>
    </label>
  )
}

/** A heading inside a section, with an optional line of help. */
export function SubHeading({ title, children }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-un1t-text green:text-[15px]">{title}</h3>
      {children && <p className={`mt-0.5 ${HINT}`}>{children}</p>}
    </div>
  )
}

/** Something the person should notice before saving. */
export function Notice({ children }) {
  return <p className="rounded-lg bg-tone-apricot px-3 py-2 text-sm text-tone-apricot-ink">{children}</p>
}

/** What can only be done once the event is saved. */
export function SaveFirst({ children }) {
  return <p className="rounded-lg bg-un1t-control px-3 py-2 text-sm text-un1t-subtle">{children}</p>
}

export function UploadError({ children }) {
  return <p role="alert" className="rounded-lg bg-tone-rose px-3 py-2 text-sm text-tone-rose-ink">{children}</p>
}

/** The dashed box that opens the file picker. The input stays focusable. */
export const dropClasses = (busy) => clsx(
  'flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-un1t-border bg-un1t-bg px-2 text-center text-sm text-un1t-subtle hover:border-un1t-muted hover:text-un1t-text focus-within:border-un1t-accent',
  busy && 'pointer-events-none opacity-50',
)
