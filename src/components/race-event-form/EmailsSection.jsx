import FormSection from '../FormSection'
import EventEmailFields from './EventEmailFields'
import { FormField } from './parts'

// EVENTS-EMAILCFG.1 — per-event email styling. Configures the two
// live transactional emails this event sends: the signup
// confirmation and the pre-event reminder. Blank fields keep the
// current default copy, wrapped in the branded shell that the accent
// colour + hero image above already tint. Hidden for lead_gen — a
// capture form sends neither a confirmation nor a reminder.
export default function EmailsSection({
  brand, confirmationIntro, confirmationSubject, confirmationTemplateId,
  emailTemplates, gapIntro, gapSubject, hostId,
  locationOptions, meta, movedIntro, movedSubject,
  reminderIntro, reminderSubject, reminderTemplateId, sendingLocationId,
  setConfirmationIntro, setConfirmationSubject, setConfirmationTemplateId, setGapIntro,
  setGapSubject, setMovedIntro, setMovedSubject, setReminderIntro,
  setReminderSubject, setReminderTemplateId, setSendingLocationId, setWaitlistIntro,
  setWaitlistSubject, waitlistIntro, waitlistSubject,
}) {
  return (
    <FormSection
      title="Emails"
      hint={(
        <>
          The words this {meta.value === 'race' ? 'race' : 'event'} sends: the signup confirmation, the reminders, the entry-moved notice, the price difference and the waitlist offer.
          Leave a field blank to keep the usual wording. The accent colour and hero image above already brand these emails.
        </>
      )}
    >
      {/* EVENT-COMMS-LOC (mig 553) — host events sit on a sender-less
          per-host anchor location, so their texts/emails need a real
          studio location's identity to send from. Hidden for internal
          events (hostId empty) — those already send from their
          own location. */}
      {hostId && (
        <FormField
          id="event-send-from"
          label="Send comms from"
          as="select"
          value={sendingLocationId}
          onChange={(e) => setSendingLocationId(e.target.value)}
          hint={<>Which {brand ? `${brand} ` : ''}location&apos;s email identity this event&apos;s emails use.</>}
        >
          {locationOptions.map((o) => (
            <option key={o.id} value={o.id}>{o.name}{o.is_master ? ' (default)' : ''}</option>
          ))}
        </FormField>
      )}

      <EventEmailFields
        title="Signup confirmation"
        description="Sent as soon as a signup is confirmed. The default copy ends with a link where the customer can change their date; custom copy keeps it only if it includes {{manage_url}}."
        subject={confirmationSubject}
        onSubject={setConfirmationSubject}
        subjectPlaceholder="{{event_name}} — you're in!"
        intro={confirmationIntro}
        onIntro={setConfirmationIntro}
        introPlaceholder="What's next: arrive 10-15 minutes early, bring water + a towel…"
        templateId={confirmationTemplateId}
        onTemplateId={setConfirmationTemplateId}
        templates={emailTemplates}
        extraTags={['{{manage_url}}', '{{amount}}', '{{amount_per_person}}']}
      />

      <div className="border-t border-un1t-border pt-4">
        <EventEmailFields
          title="Pre-event reminder"
          description="Sent automatically 3 days and 1 day before the event."
          subject={reminderSubject}
          onSubject={setReminderSubject}
          subjectPlaceholder="Reminder: {{event_name}} is tomorrow"
          intro={reminderIntro}
          onIntro={setReminderIntro}
          introPlaceholder="Before you arrive: get here 10-15 minutes early, bring water + a towel…"
          templateId={reminderTemplateId}
          onTemplateId={setReminderTemplateId}
          templates={emailTemplates}
        />
      </div>

      <div className="border-t border-un1t-border pt-4">
        <EventEmailFields
          title="Entry moved"
          description="Sent when an entry is moved onto this event from another one, by staff or by the customer from their own entry page. Carries the new date, time and fresh QR codes. The default copy ends with the change-your-date link; custom copy keeps it only if it includes {{manage_url}}."
          subject={movedSubject}
          onSubject={setMovedSubject}
          subjectPlaceholder="Your entry has moved to {{event_name}}"
          intro={movedIntro}
          onIntro={setMovedIntro}
          introPlaceholder="What's next: arrive 10-15 minutes before your start, bring water and a towel. Your old tickets no longer work."
          showTemplate={false}
          extraTags={['{{old_event_name}}', '{{old_when}}', '{{manage_url}}']}
        />
      </div>

      <div className="border-t border-un1t-border pt-4">
        <EventEmailFields
          title="Pay the difference"
          description="The payment-link email staff send for a moved entry's price difference. The pay button and the 24-hour note are always included. The receipt sent once it is paid uses fixed wording."
          subject={gapSubject}
          onSubject={setGapSubject}
          subjectPlaceholder="The price difference for {{event_name}}"
          intro={gapIntro}
          onIntro={setGapIntro}
          introPlaceholder="Questions about the difference? Reply to this email."
          showTemplate={false}
          extraTags={['{{difference}}', '{{old_event_name}}']}
        />
      </div>

      <div className="border-t border-un1t-border pt-4">
        <EventEmailFields
          title="Waitlist offer"
          description="Sent to everyone on the waitlist at once when a spot opens up. The Book now button and the link are always included; the first to book gets the place."
          subject={waitlistSubject}
          onSubject={setWaitlistSubject}
          subjectPlaceholder="A spot opened up for {{event_name}}"
          intro={waitlistIntro}
          onIntro={setWaitlistIntro}
          introPlaceholder="It goes to the first person to book. If it's gone by the time you look, you stay on the list."
          showTemplate={false}
          extraTags={['{{claim_url}}']}
        />
      </div>
    </FormSection>
  )
}
