// Name, category, language and the picker group.
import { Field } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import FormSection from '@/components/FormSection'

const CATEGORIES = [
  { value: 'MARKETING', label: 'Marketing', description: 'Promotions, offers, updates' },
  { value: 'UTILITY', label: 'Utility', description: 'Order updates, booking confirmations' },
  { value: 'AUTHENTICATION', label: 'Authentication', description: 'OTP and verification codes' },
]

export default function DetailsFields({ name, setName, category, setCategory, language, setLanguage, displayGroup, onGroupChange, onGroupBlur, groupSaved, groupError, groupSuggestions, locked }) {
  return (
    <FormSection title="Details">
      <Field id="wa-template-name" label="Template name" required hint="Lowercase letters, numbers, and underscores only">
        {(p) => (
          <input {...p} type="text" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. welcome_new_member" disabled={locked} className={`${INPUT} w-full`} />
        )}
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="wa-template-category" label="Category" required>
          {(p) => (
            <select {...p} value={category} onChange={e => setCategory(e.target.value)} disabled={locked} className={`${INPUT} w-full`}>
              {CATEGORIES.map(c => (
                <option key={c.value} value={c.value}>{c.label}: {c.description}</option>
              ))}
            </select>
          )}
        </Field>
        <Field id="wa-template-language" label="Language">
          {(p) => (
            <select {...p} value={language} onChange={e => setLanguage(e.target.value)} disabled={locked} className={`${INPUT} w-full`}>
              <option value="en">English</option>
              <option value="en_US">English (US)</option>
              <option value="en_GB">English (UK)</option>
            </select>
          )}
        </Field>
      </div>

      <Field
        id="wa-template-group"
        label={<>Group{groupSaved && <span role="status" className="ml-2 text-sm font-medium text-tone-mint-ink">Saved</span>}</>}
        hint="Groups templates together in the inbox picker. It is not sent to Meta, and can be changed even after approval."
        error={groupError}
      >
        {(p) => (
          <>
            <input {...p} type="text" list="wa-template-editor-groups" value={displayGroup} onChange={e => onGroupChange(e.target.value)} onBlur={onGroupBlur} placeholder="e.g. Bookings, Payments, Leads" className={`${INPUT} w-full`} />
            <datalist id="wa-template-editor-groups">
              {groupSuggestions.map(g => <option key={g} value={g} />)}
            </datalist>
          </>
        )}
      </Field>
    </FormSection>
  )
}
