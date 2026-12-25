// "Add to Contacts" for a WhatsApp sender who is not a contact yet. Display
// only: WAInbox holds the form's state and saves it.
import { UserPlus, X } from 'lucide-react'
import { Button } from '@/components/ui'
import { ICON_BUTTON, INPUT, TOUCH } from './styles'

const LABEL = 'mb-1 block text-sm font-semibold text-un1t-text'

export default function WAAddContactForm({ form, onChange, onSubmit, onClose, saving, error }) {
  return (
    <div className="max-h-[60%] shrink-0 overflow-y-auto border-b border-un1t-border bg-un1t-surface px-4 py-4 md:px-6">
      <div className="mb-3 flex items-center justify-between">
        <h4 className="text-base font-bold">Add to Contacts</h4>
        <Button type="button" variant="ghost" size="icon" icon={X} aria-label="Close" onClick={onClose} className={ICON_BUTTON} />
      </div>
      <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
        <label>
          <span className={LABEL}>Full name</span>
          <input
            type="text"
            value={form.name}
            onChange={e => onChange({ ...form, name: e.target.value, first_name: e.target.value.split(' ')[0] })}
            className={INPUT}
          />
        </label>
        <label>
          <span className={LABEL}>Email (optional)</span>
          <input
            type="email"
            value={form.email}
            onChange={e => onChange({ ...form, email: e.target.value })}
            className={INPUT}
          />
        </label>
        <label>
          <span className={LABEL}>Pipeline stage</span>
          <select value={form.pipeline_stage} onChange={e => onChange({ ...form, pipeline_stage: e.target.value })} className={INPUT}>
            <option value="new">New</option>
            <option value="contacted">Contacted</option>
            <option value="trial_booked">Trial Booked</option>
            <option value="trial_attended">Trial Attended</option>
            <option value="negotiation">Negotiation</option>
            <option value="won">Won</option>
          </select>
        </label>
        <label className="flex cursor-pointer items-center gap-2.5 text-sm max-md:min-h-[44px] sm:self-end sm:pb-2">
          <input
            type="checkbox"
            checked={form.add_to_pipeline}
            onChange={e => onChange({ ...form, add_to_pipeline: e.target.checked })}
            className="h-5 w-5 rounded border-un1t-border"
          />
          Add to pipeline
        </label>
      </div>
      {error && <p role="alert" className="mt-3 text-sm font-semibold text-un1t-danger">{error}</p>}
      <div className="mt-4 flex gap-2">
        <Button type="button" size="sm" variant="secondary" onClick={onClose} className={TOUCH}>Cancel</Button>
        <Button type="button" size="sm" icon={UserPlus} disabled={saving || !form.name.trim()} onClick={onSubmit} className={TOUCH}>
          {saving ? 'Adding…' : 'Add contact'}
        </Button>
      </div>
    </div>
  )
}
