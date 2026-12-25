import clsx from 'clsx'
import FormSection from '../FormSection'
import { KINDS } from './kinds'

// Kind picker. Interactive on create; locked on edit because
// changing kind on a saved event would orphan its data
// (race waves on a workshop, etc.). The lock-on-edit message
// tells the operator how to do it intentionally if needed.
export default function KindPicker({ handleKindChange, isEditing, kind }) {
  return (
    <FormSection
      title="Event type"
      hint={isEditing
        ? 'The type is fixed once an event exists, because its signups and waves depend on it. Create a new event if you need a different type.'
        : undefined}
    >
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {KINDS.map((k) => {
          const Icon = k.icon
          const on = kind === k.value
          return (
            <button
              key={k.value}
              type="button"
              aria-pressed={on}
              disabled={isEditing && !on}
              onClick={() => handleKindChange(k.value)}
              className={clsx(
                'rounded-lg border p-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-un1t-accent',
                on
                  ? 'border-un1t-accent bg-un1t-selected text-un1t-text ring-1 ring-un1t-accent'
                  : 'border-un1t-border bg-un1t-bg text-un1t-text hover:border-un1t-muted disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-un1t-border',
              )}
            >
              <span className="flex items-center gap-2 text-sm font-semibold">
                <Icon size={16} aria-hidden="true" /> {k.label}
              </span>
              <span className="mt-1 block text-sm text-un1t-subtle">{k.description}</span>
            </button>
          )
        })}
      </div>
    </FormSection>
  )
}
