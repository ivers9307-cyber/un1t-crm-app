import { Field } from '@/components/ui'
import { INPUT } from '../field-classes'

export const FULL = `${INPUT} w-full`

/** A label with one input under it. Everything else is passed to the input. */
export function TextField({ id, label, hint, required, wrapClassName, ...input }) {
  return (
    <Field id={id} label={label} hint={hint} required={required} className={wrapClassName}>
      {(p) => <input type="text" {...p} {...input} className={FULL} />}
    </Field>
  )
}

/** The email template picker, the same for the confirmation and each reminder. */
export function EmailTemplateField({ id, value, onChange, emailTemplates }) {
  return (
    <div>
      <Field id={id} label="Email template">
        {(p) => (
          <select {...p} value={value} onChange={e => onChange(e.target.value)} className={FULL}>
            <option value="">Select a template</option>
            {(emailTemplates || []).map(t => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        )}
      </Field>
      {emailTemplates && emailTemplates.length === 0 && (
        <Warning>No email templates yet. Create one in Communications → Templates first.</Warning>
      )}
    </div>
  )
}

export function Warning({ children }) {
  return <p className="mt-2 rounded-lg bg-tone-apricot px-3 py-2 text-sm text-tone-apricot-ink">{children}</p>
}

/** An on/off box with its words, tall enough to press on a phone. */
export function CheckField({ label, ...input }) {
  return (
    <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-sm text-un1t-text md:min-h-0">
      <input type="checkbox" {...input} className="h-5 w-5 shrink-0 accent-un1t-accent" />
      <span>{label}</span>
    </label>
  )
}

export const MERGE_TAGS_HINT =
  "Merge tags: {{first_name}}, {{event_name}}, {{event_time}}. In the email template, {{manage_url}} is the customer's link to cancel or reschedule (up to 2 hours before)."
