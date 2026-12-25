import { Loader2, ImagePlus, X as XIcon } from 'lucide-react'
import { Button } from '@/components/ui'
import FormSection from '../FormSection'
import { dropClasses, HINT, SaveFirst, UploadError } from './parts'

// TV-display logos. Race-only — non-race kinds don't have a
// TV display board. Within race, only shown after the event
// exists because the upload route needs an id to namespace
// the storage path.
export default function TvLogosSection({ handleLogoRemove, handleLogoUpload, isEditing, logoBusy, logoError, logos }) {
  return (
    <FormSection
      title="TV display logos"
      hint="Up to 3 logos in the header of the race TV display. Use the same height across logos for the cleanest look. PNG, JPEG, WebP or SVG, up to 2MB each."
    >
      {!isEditing ? (
        <SaveFirst>Save the race first. You&apos;ll be able to add logos after it&apos;s created.</SaveFirst>
      ) : (
        <>
          {logoError && <UploadError>{logoError}</UploadError>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[0, 1, 2].map((slot) => (
              <LogoSlot
                key={slot}
                slot={slot}
                url={logos[slot]}
                busy={logoBusy === slot}
                onPick={(file) => handleLogoUpload(slot, file)}
                onRemove={() => handleLogoRemove(slot)}
              />
            ))}
          </div>
          <p className={HINT}>
            A logo is uploaded straight away. Their order is kept only when you press <strong>Save Changes</strong> below.
          </p>
        </>
      )}
    </FormSection>
  )
}

// Mig 092: a single TV-logo slot. Empty state shows a dashed
// dropzone-style button; populated state shows the image with a
// remove (X) button. Clicking the slot opens the file picker.
function LogoSlot({ slot, url, busy, onPick, onRemove }) {
  const inputId = `race-logo-input-${slot}`
  if (url) {
    return (
      <div className="relative flex aspect-video items-center justify-center rounded-lg border border-un1t-border bg-un1t-control p-3">
        <img src={url} alt={`Logo ${slot + 1}`} className="max-h-full max-w-full object-contain" />
        <Button
          variant="secondary"
          size="icon"
          icon={XIcon}
          loading={busy}
          onClick={onRemove}
          aria-label={`Remove logo ${slot + 1}`}
          title="Remove logo"
          className="absolute right-1 top-1"
        />
      </div>
    )
  }
  return (
    <label htmlFor={inputId} className={`aspect-video ${dropClasses(busy)}`}>
      {busy ? <Loader2 size={20} className="animate-spin" aria-hidden="true" /> : <ImagePlus size={20} aria-hidden="true" />}
      <span>{busy ? 'Uploading…' : `Add logo ${slot + 1}`}</span>
      <input
        id={inputId}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) onPick(f)
          e.target.value = '' // reset so re-picking the same file fires onChange
        }}
      />
    </label>
  )
}
