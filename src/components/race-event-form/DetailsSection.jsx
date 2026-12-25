import { ImagePlus } from 'lucide-react'
import { Field } from '@/components/ui'
import FormSection from '../FormSection'
import { TEXT_LINK } from '../field-classes'
import { FormField, FULL, Notice } from './parts'

const NAME_EXAMPLE = {
  race: 'Hyrox race sim, May 2026',
  workshop: 'Mobility workshop, May 2026',
  seminar: 'Nutrition seminar, May 2026',
  masterclass: 'Olympic-lift masterclass, May 2026',
}

// What the event is: the studio, its name, its link and its description.
export default function DetailsSection({
  autoSlug, description, isEditing, locationId,
  meta, name, onNameChange, onOwnerChange,
  ownerLabel, ownerMoved, ownerOptions, race,
  setDescription, setSlug, setSlugAuto, slug,
  slugAuto,
}) {
  return (
    <FormSection title={meta.sectionLabel}>
      {/* EVENT-OWNER.1 — which studio runs the event. Shared or not, the
          owner decides the inbox, the templates and where new sign-ups'
          contacts live. */}
      <div className="space-y-2">
        <Field
          id="event-owner"
          label="Studio"
          hint="The studio that runs this event: its inbox, email templates and new sign-ups belong here. “Shared” only lists it at every studio too."
        >
          {(p) => (ownerOptions.length > 1 ? (
            <select {...p} value={locationId || ''} onChange={(e) => onOwnerChange(e.target.value)} className={FULL}>
              {ownerOptions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          ) : (
            <div id="event-owner" className="text-sm text-un1t-text">{ownerLabel || 'Not known'}</div>
          ))}
        </Field>
        {ownerMoved && (
          <Notice>
            Saving moves this event to {ownerLabel}. Its custom email templates reset to the default look, and new sign-ups&apos; contacts are filed under {ownerLabel}. Existing registrations and the public link don&apos;t change.
          </Notice>
        )}
      </div>

      <FormField
        id="event-name"
        label="Name"
        required
        value={name}
        onChange={e => onNameChange(e.target.value)}
        placeholder={NAME_EXAMPLE[meta.value] || 'Open day, May 2026'}
      />

      <div>
        <FormField
          id="event-slug"
          label={<>Link name {slugAuto && <span className="font-normal text-un1t-subtle">(made for you)</span>}</>}
          value={slug}
          onChange={e => { const v = e.target.value.toLowerCase(); setSlug(v); setSlugAuto(!v) }}
          disabled={isEditing}
          pattern="^[a-z0-9]+(-[a-z0-9]+)*$"
          placeholder={autoSlug}
          className={`${FULL} font-mono`}
          hint={(
            <>
              Public signup page is at <span className="break-all font-mono">/event/{slug || autoSlug}</span>.
              {!isEditing && slugAuto && ' Built from the studio, date and first start time. Type your own to override it (a number is added if it is taken).'}
              {isEditing && ' It cannot be changed after creation, because that would break shared links.'}
            </>
          )}
        />
        {/* QR-code download is operator-only and only renders for
            saved events (it needs an id to look up). */}
        {isEditing && race?.id && (
          <a
            href={`/api/events/${race.id}/qr-code`}
            download
            className={`mt-2 inline-flex min-h-[44px] items-center gap-1.5 text-sm md:min-h-0 ${TEXT_LINK}`}
            title="Download a printable QR code that links to the public signup page"
          >
            <ImagePlus size={16} aria-hidden="true" /> Download QR code (PNG)
          </a>
        )}
      </div>

      <FormField
        id="event-description"
        label="Description"
        as="textarea"
        rows={3}
        value={description}
        onChange={e => setDescription(e.target.value)}
        placeholder={meta.value === 'race' ? 'Tell teams what to expect…' : 'Tell attendees what to expect: agenda, materials, who it\'s for…'}
      />
    </FormSection>
  )
}
