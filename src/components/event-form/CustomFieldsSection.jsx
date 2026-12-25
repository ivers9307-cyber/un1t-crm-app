import { Plus, Trash2 } from 'lucide-react'
import { Button, Field } from '@/components/ui'
import FormSection from '../FormSection'
import { CheckField, FULL, TextField } from './fields'

const FIELD_TYPES = [
  { value: 'text', label: 'Text input' },
  { value: 'textarea', label: 'Text area' },
  { value: 'dropdown', label: 'Dropdown' },
  { value: 'checkbox', label: 'Checkbox' },
  { value: 'radio', label: 'Radio buttons' },
]

// Custom Form Fields
export default function CustomFieldsSection({ customFields, addCustomField, updateField, updateFieldOptions, removeField }) {
  return (
    <FormSection
      title="Custom form fields"
      hint="Name, email, and phone are always included. Add custom fields for extra information."
      action={<Button variant="secondary" size="sm" icon={Plus} onClick={addCustomField}>Add field</Button>}
    >
      {customFields.length === 0 ? (
        <p className="text-sm text-un1t-subtle">No custom fields added yet.</p>
      ) : (
        <div className="divide-y divide-un1t-border border-t border-un1t-border">
          {customFields.map((field, index) => (
            <div key={field.id} className="space-y-4 py-4 last:pb-0">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <TextField id={`field-label-${field.id}`} label="Label" value={field.label} onChange={e => updateField(index, 'label', e.target.value)} placeholder="e.g. Experience level" />
                <Field id={`field-type-${field.id}`} label="Type">
                  {(p) => (
                    <select {...p} value={field.type} onChange={e => updateField(index, 'type', e.target.value)} className={FULL}>
                      {FIELD_TYPES.map(t => (
                        <option key={t.value} value={t.value}>{t.label}</option>
                      ))}
                    </select>
                  )}
                </Field>
              </div>
              {['dropdown', 'radio'].includes(field.type) && (
                <TextField
                  id={`field-options-${field.id}`}
                  label="Options (comma-separated)"
                  value={(field.options || []).join(', ')}
                  onChange={e => updateFieldOptions(index, e.target.value)}
                  placeholder="e.g. Beginner, Intermediate, Advanced"
                />
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CheckField label="Required field" checked={field.required} onChange={e => updateField(index, 'required', e.target.checked)} />
                <Button variant="ghost" size="sm" icon={Trash2} className="!text-un1t-danger" onClick={() => removeField(index)}>Remove field</Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </FormSection>
  )
}
