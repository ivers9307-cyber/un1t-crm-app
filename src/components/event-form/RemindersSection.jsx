import { Plus, Trash2 } from 'lucide-react'
import { Button, Loading } from '@/components/ui'
import FormSection from '../FormSection'
import { EmailTemplateField, MERGE_TAGS_HINT, TextField } from './fields'

// Reminders — multi-reminder (mig 076)
export default function RemindersSection({ reminders, remindersLoaded, addReminder, updateReminder, removeReminder, emailTemplates }) {
  return (
    <FormSection
      title="Reminders"
      hint={(
        <>
          Set as many email reminders as you want, e.g. 24h before + 2h before.
          Reminders are treated as transactional / utility messages: marketing opt-outs are
          ignored, but contacts who&apos;ve opted out of <em>administrative</em> messages won&apos;t
          receive them. The cron checks every 5 minutes; actual send time is within ±1 hour of
          the configured offset.
        </>
      )}
      action={<Button variant="secondary" size="sm" icon={Plus} onClick={addReminder}>Add reminder</Button>}
    >
      {!remindersLoaded && <Loading inline size="sm" label="Loading reminders…" />}

      {remindersLoaded && reminders.length === 0 && (
        <p className="text-sm text-un1t-subtle">
          No reminders configured. Click <strong className="text-un1t-text">Add reminder</strong> to send one (or many) before each booking.
        </p>
      )}

      {remindersLoaded && reminders.map((r, idx) => (
        <div key={r.id || r._localId || idx} className="space-y-4 border-t border-un1t-border pt-4">
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-semibold text-un1t-text">Reminder {idx + 1}</h3>
            <Button variant="ghost" size="sm" icon={Trash2} className="!text-un1t-danger" onClick={() => removeReminder(idx)} title="Remove this reminder">
              Remove
            </Button>
          </div>
          <TextField
            id={`reminder-hours-${idx}`}
            label="Send this many hours before"
            hint="Common: 24 = day before · 2 = couple of hours before · 0.5 = 30 min before"
            wrapClassName="max-w-sm"
            type="number"
            min={0}
            step={0.5}
            value={r.hours_before ?? 24}
            onChange={e => updateReminder(idx, { hours_before: parseFloat(e.target.value) || 0 })}
          />
          <EmailTemplateField id={`reminder-template-${idx}`} value={r.email_template_id || ''} onChange={v => updateReminder(idx, { email_template_id: v })} emailTemplates={emailTemplates} />
          <TextField
            id={`reminder-subject-${idx}`}
            label="Subject (optional override)"
            hint={MERGE_TAGS_HINT}
            value={r.email_subject || ''}
            onChange={e => updateReminder(idx, { email_subject: e.target.value })}
            placeholder="Defaults to the template subject, or 'Reminder: <event name>'"
          />
        </div>
      ))}
    </FormSection>
  )
}
