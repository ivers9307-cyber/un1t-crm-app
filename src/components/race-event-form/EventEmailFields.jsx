import { useId } from 'react'
import { FormField, SubHeading } from './parts'

// EVENTS-EMAILCFG.1 — one email's operator controls: a subject line, an
// intro/body textarea (with a merge-tag hint), and an "Advanced" full-template
// picker. Presentation only — all state lives in RaceEventForm. A blank
// subject/intro falls back to the default copy server-side; the picker's empty
// option keeps the branded shell (tinted by the event's accent + hero image).
export default function EventEmailFields({
  title,
  description,
  subject,
  onSubject,
  subjectPlaceholder,
  intro,
  onIntro,
  introPlaceholder,
  templateId,
  onTemplateId,
  templates,
  showTemplate = true,
  extraTags = [],
}) {
  const id = useId()
  return (
    <div className="space-y-4">
      <SubHeading title={title}>{description}</SubHeading>
      <FormField
        id={`${id}-subject`}
        label="Subject"
        value={subject}
        onChange={(e) => onSubject(e.target.value)}
        placeholder={subjectPlaceholder}
        hint="Blank = the default subject."
      />
      <FormField
        id={`${id}-intro`}
        label="Intro / body"
        as="textarea"
        rows={3}
        value={intro}
        onChange={(e) => onIntro(e.target.value)}
        placeholder={introPlaceholder}
        hint={(
          <>
            Merge tags: <code>{'{{event_name}}'}</code>, <code>{'{{team_name}}'}</code>, <code>{'{{when}}'}</code>, <code>{'{{location}}'}</code>
            {extraTags.map((t) => (<span key={t}>, <code>{t}</code></span>))}. Blank = the default copy.
          </>
        )}
      />
      {showTemplate && (
        <FormField
          id={`${id}-template`}
          label="Advanced: use a full template"
          as="select"
          value={templateId}
          onChange={(e) => onTemplateId(e.target.value)}
          hint="Replaces the intro/body above with a saved email template. The subject line still applies."
        >
          <option value="">Branded default (uses this event&apos;s colour + hero image)</option>
          {templates.map((t) => (
            <option key={t.id} value={t.id}>{t.name}</option>
          ))}
        </FormField>
      )}
    </div>
  )
}
