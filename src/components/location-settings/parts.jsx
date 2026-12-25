// What every part of a studio's settings is built from: its heading, what it
// says while loading or when it could not be read, and its own save row.
import { Check } from 'lucide-react'
import { Button, Loading } from '@/components/ui'
import FormSection from '../FormSection'
import NoteStrip from '../NoteStrip'
import ReadFailedNote from '../settings/ReadFailedNote'
import { SwitchRow } from '../staff-form/parts'

/** `what` finishes "Could not load …". Nothing else is drawn until it loads. */
export function SettingSection({ title, hint, state = 'ready', what, onRetry, reason, children }) {
  return (
    <FormSection title={title} hint={hint}>
      {state === 'loading' && <Loading inline size="sm" label={`Loading ${what}…`} className="text-un1t-subtle" />}
      {state === 'failed' && <LoadFailed what={what} onRetry={onRetry} reason={reason} />}
      {state === 'ready' && children}
    </FormSection>
  )
}

/** The usual note, with the server's own reason under it when it gave one. */
export function LoadFailed({ what, onRetry, reason }) {
  return (
    <div className="space-y-2">
      <ReadFailedNote what={what} onRetry={onRetry} />
      {reason && <Problem>{reason}</Problem>}
    </div>
  )
}

/** The part's switch. Someone who may only look sees the word, not a switch. */
export function MainSwitch({ canEdit, label, name, checked, onChange }) {
  if (!canEdit) return <p className="text-sm font-medium text-un1t-text">{label}: {checked ? 'On' : 'Off'}</p>
  return <SwitchRow label={label} name={name} checked={checked} onChange={onChange} />
}

/** One line under a control that stops a save. */
export function Problem({ children }) {
  return <p role="alert" className="text-sm font-medium text-un1t-danger">{children}</p>
}

/** What went wrong with the last save, then the part's own Save. */
export function SaveRow({ canEdit = true, label = 'Save', error, saving, saved, savedText = 'Saved', disabled, onSave, children }) {
  return (
    <div className="space-y-3">
      {error && <NoteStrip>{error}</NoteStrip>}
      {(canEdit || saved) && (
        <div className="flex flex-wrap items-center gap-3">
          {canEdit && (
            <Button type="button" className="max-md:min-h-[44px]" loading={saving} disabled={disabled} onClick={onSave}>
              {label}
            </Button>
          )}
          {children}
          {saved && (
            <span role="status" className="inline-flex items-center gap-1 text-sm font-medium text-tone-mint-ink">
              <Check size={16} aria-hidden="true" /> <span>{savedText}</span>
            </span>
          )}
        </div>
      )}
    </div>
  )
}
