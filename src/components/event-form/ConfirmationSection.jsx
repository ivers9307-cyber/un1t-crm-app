import { Mail, MessageCircle } from 'lucide-react'
import { Field } from '@/components/ui'
import FormSection from '../FormSection'
import { chipClasses } from '../field-classes'
import { CheckField, EmailTemplateField, FULL, MERGE_TAGS_HINT, TextField, Warning } from './fields'

// Booking confirmation (mig 077). One-shot message sent at
// booking creation time. Per-event-type config — singular
// (vs reminders which are multi-row).
export default function ConfirmationSection({
  confirmationEnabled, setConfirmationEnabled, confirmationChannels, toggleConfirmationChannel,
  confirmEmail, confirmWhatsapp, confirmationEmailTemplateId, setConfirmationEmailTemplateId,
  confirmationEmailSubject, setConfirmationEmailSubject, confirmationWaTemplateId, setConfirmationWaTemplateId,
  emailTemplates, waTemplates,
}) {
  return (
    <FormSection
      title="Booking confirmation"
      hint="Sent immediately when a customer submits a booking, before any reminders fire. Treated as a transactional / utility message: administrative opt-out is honoured, marketing opt-out isn't. Send it by email, WhatsApp, or both."
      action={<CheckField label="Enabled" checked={confirmationEnabled} onChange={e => setConfirmationEnabled(e.target.checked)} />}
    >
      {confirmationEnabled && (
        <div className="space-y-4">
          <div>
            <p id="confirmation-channels" className="mb-2 text-sm font-medium text-un1t-text">Channels</p>
            <div role="group" aria-labelledby="confirmation-channels" className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => toggleConfirmationChannel('email')}
                aria-pressed={confirmationChannels.includes('email')}
                className={chipClasses(confirmationChannels.includes('email'))}
              >
                <Mail size={16} aria-hidden="true" /> Email
              </button>
              <button
                type="button"
                onClick={() => toggleConfirmationChannel('whatsapp')}
                aria-pressed={confirmationChannels.includes('whatsapp')}
                className={chipClasses(confirmationChannels.includes('whatsapp'))}
              >
                <MessageCircle size={16} aria-hidden="true" /> WhatsApp
              </button>
            </div>
            <p className="mt-2 text-sm text-un1t-subtle">
              Pick one or both. Both = a separate email and WhatsApp message go out at booking time.
            </p>
          </div>

          {confirmEmail && (
            <div className="space-y-4 border-t border-un1t-border pt-4">
              <h3 className="font-semibold text-un1t-text">Email</h3>
              <EmailTemplateField id="confirmation-email-template" value={confirmationEmailTemplateId} onChange={setConfirmationEmailTemplateId} emailTemplates={emailTemplates} />
              <TextField
                id="confirmation-email-subject"
                label="Subject (optional override)"
                hint={MERGE_TAGS_HINT}
                value={confirmationEmailSubject}
                onChange={e => setConfirmationEmailSubject(e.target.value)}
                maxLength={500}
                placeholder="Defaults to the template subject, or 'Booking confirmed: <event name>'"
              />
            </div>
          )}

          {confirmWhatsapp && (
            <div className="space-y-4 border-t border-un1t-border pt-4">
              <h3 className="font-semibold text-un1t-text">WhatsApp</h3>
              <div>
                <Field
                  id="confirmation-wa-template"
                  label="Approved template"
                  hint="Fills the template's variables in order: {1} first name, {2} day + time, {3} event name. Goes to the contact's WhatsApp number, and is skipped for anyone who has opted out."
                >
                  {(p) => (
                    <select {...p} value={confirmationWaTemplateId} onChange={e => setConfirmationWaTemplateId(e.target.value)} className={FULL}>
                      <option value="">Select a template</option>
                      {(waTemplates || []).map(t => (
                        <option key={t.id} value={t.id}>{t.name}{t.language ? ` (${t.language})` : ''}</option>
                      ))}
                    </select>
                  )}
                </Field>
                {waTemplates && waTemplates.length === 0 && (
                  <Warning>No approved Utility templates at this studio yet. Add one under WhatsApp → Templates (category: Utility) and sync.</Warning>
                )}
              </div>
            </div>
          )}

          {confirmationChannels.length === 0 && (
            <Warning>Pick at least one channel. The confirmation won&apos;t be sent without one.</Warning>
          )}
        </div>
      )}
    </FormSection>
  )
}
