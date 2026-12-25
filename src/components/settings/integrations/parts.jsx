'use client'
// The pieces every connection screen is built from: a quiet intro line, one
// group of settings, a hidden key's field and how a save went.
import { useId } from 'react'
import clsx from 'clsx'
import { CheckCircle2 } from 'lucide-react'
import { Button, Field } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { FULL, HINT, TOUCH } from '../../staff-form/parts'

export { FULL, HINT, TOUCH }
export const CODE = 'rounded bg-un1t-control px-1 py-0.5 font-mono text-xs text-un1t-text break-words'

export const NO_ANSWER = 'No answer came back, so this may not be saved. Everything you typed is still here. Check your connection and save again.'

/** For `await fetch(…).catch(noAnswer())`: a dropped connection is "not known", never "failed". */
export const noAnswer = (words = NO_ANSWER) => () => { throw new Error(words) }

/** One group of settings. Groups are parted by a thin line, not boxed. */
export function Group({ title, hint, tag, action, first = false, className, children, ...rest }) {
  return (
    <section className={clsx('space-y-3', !first && 'border-t border-un1t-border pt-5', className)} {...rest}>
      {(title || action) && (
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-un1t-text green:text-[17px] green:font-bold">{title}</h3>
            {tag}
          </div>
          {action}
        </div>
      )}
      {hint && <div className={`max-w-prose ${HINT}`}>{hint}</div>}
      {children}
    </section>
  )
}

/** It worked, in words. */
export function SavedNote({ className, children = 'Saved' }) {
  return (
    <span role="status" className={clsx('inline-flex items-center gap-1.5 text-sm font-medium text-tone-mint-ink', className)}>
      <CheckCircle2 size={16} className="shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </span>
  )
}

/** It did not work, or we do not know: the words, or nothing. */
export function ErrorNote({ className, children }) {
  return children ? <NoteStrip className={className}>{children}</NoteStrip> : null
}

/** The one main button of a form, with how the last save went beside it. */
export function SaveRow({ onSave, saving, disabled = false, label = 'Save', savingLabel = 'Saving…', saved, children, ...rest }) {
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-un1t-border pt-4">
      <Button onClick={onSave} loading={saving} disabled={disabled || saving} className={TOUCH} {...rest}>
        {saving ? savingLabel : label}
      </Button>
      {children}
      {saved}
    </div>
  )
}

/**
 * A key or token that is never shown. The box is always blank; the line under
 * it says whether one is stored, and leaving it blank keeps that one.
 */
export function SecretField({ id, label, isSet, value, onChange, className, ...rest }) {
  return (
    <Field id={id} label={label} className={className}>
      <input
        id={id}
        type="password"
        autoComplete="new-password"
        aria-describedby={`${id}-status`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={isSet ? 'Saved (hidden). Type to replace.' : ''}
        className={`${FULL} font-mono`}
        {...rest}
      />
      <p id={`${id}-status`} className={`mt-1 ${HINT}`}>
        {isSet ? 'Currently set. Leave blank to keep it, or enter a new value to replace it.' : 'Not set yet.'}
      </p>
    </Field>
  )
}

/** A labelled box; every other prop goes to the control. `as` is input, select or textarea. */
export function Box({ id, label, hint, error, required, mono = false, as: As = 'input', className, boxClassName, children, ...rest }) {
  const made = useId()
  return (
    <Field id={id || made} label={label} hint={hint} error={error} required={required} className={className}>
      {(p) => (
        <As {...p} {...(As === 'input' && !rest.type ? { type: 'text' } : {})} {...rest} className={clsx(FULL, mono && 'font-mono', boxClassName)}>
          {children}
        </As>
      )}
    </Field>
  )
}
