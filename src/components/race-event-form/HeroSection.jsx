import { Loader2, ImagePlus, X as XIcon } from 'lucide-react'
import { Button, Field } from '@/components/ui'
import FormSection from '../FormSection'
import { INPUT } from '../field-classes'
import { dropClasses, HINT, SaveFirst, UploadError } from './parts'

// Public-page hero image + accent colour. Shown for every kind —
// every public event page has a hero. The upload UX mirrors the
// TV-logo slot but as a single hero: it needs a saved event
// first (the /hero route namespaces storage by id), whereas the
// accent colour persists via the main save payload and so is
// always editable.
export default function HeroSection({ accentHex, handleHeroRemove, handleHeroUpload, heroBusy, heroError, heroUrl, isEditing, meta, setAccentHex }) {
  const noun = meta.value === 'race' ? 'race' : 'event'
  return (
    <FormSection title="Hero image" hint={`A wide banner at the top of the public ${noun} page. PNG, JPEG or WebP, up to 5MB.`}>
      {!isEditing ? (
        <SaveFirst>Save the {noun} first. You&apos;ll be able to add a hero image after it&apos;s created.</SaveFirst>
      ) : (
        <>
          {heroError && <UploadError>{heroError}</UploadError>}
          {heroUrl ? (
            <div className="relative overflow-hidden rounded-lg border border-un1t-border bg-un1t-control">
              <img src={heroUrl} alt="Event hero" className="max-h-56 w-full object-cover" />
              <Button
                variant="secondary"
                size="icon"
                icon={XIcon}
                loading={heroBusy}
                onClick={handleHeroRemove}
                aria-label="Remove hero image"
                title="Remove hero image"
                className="absolute right-2 top-2"
              />
            </div>
          ) : (
            <label htmlFor="event-hero-input" className={`h-40 ${dropClasses(heroBusy)}`}>
              {heroBusy ? <Loader2 size={24} className="animate-spin" aria-hidden="true" /> : <ImagePlus size={24} aria-hidden="true" />}
              <span>{heroBusy ? 'Uploading…' : 'Add hero image'}</span>
              <input
                id="event-hero-input"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) handleHeroUpload(f)
                  e.target.value = '' // reset so re-picking the same file fires onChange
                }}
              />
            </label>
          )}
          <p className={HINT}>The image is uploaded straight away.</p>
        </>
      )}

      {/* Accent colour — optional, clearable. Persisted via the main
          save payload, so it's editable on create and edit. */}
      <Field
        id="event-accent"
        label="Accent colour"
        className="border-t border-un1t-border pt-4"
        hint={`Optional brand colour for the public ${noun} page. Leave blank to use the default.`}
      >
        {(p) => (
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={/^#[0-9a-fA-F]{6}$/.test(accentHex) ? accentHex : '#000000'}
              onChange={e => setAccentHex(e.target.value)}
              aria-label="Accent colour picker"
              className="h-11 w-12 shrink-0 cursor-pointer rounded-lg border border-un1t-border bg-un1t-bg p-1"
            />
            <input
              {...p}
              type="text"
              value={accentHex}
              onChange={e => setAccentHex(e.target.value.trim())}
              placeholder="#000000"
              pattern="^#[0-9a-fA-F]{6}$"
              className={`${INPUT} w-32 font-mono`}
            />
            {accentHex && <Button variant="ghost" size="sm" onClick={() => setAccentHex('')}>Clear</Button>}
          </div>
        )}
      </Field>
    </FormSection>
  )
}
