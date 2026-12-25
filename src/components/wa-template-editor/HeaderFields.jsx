// The optional header: words with their sample values, or an uploaded file.
import { Upload, FileText, Video, X } from 'lucide-react'
import { Button } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import SampleValues from './SampleValues'

// Meta's published caps (May 2026). Same for every template category.
const MEDIA_LIMITS = {
  IMAGE:    { mimes: 'image/jpeg,image/png',          accept: '.jpg,.jpeg,.png',  maxMb: 5,   label: 'JPG or PNG, max 5 MB' },
  VIDEO:    { mimes: 'video/mp4,video/3gpp',          accept: '.mp4,.3gp',        maxMb: 16,  label: 'MP4 or 3GPP, max 16 MB' },
  DOCUMENT: { mimes: 'application/pdf',               accept: '.pdf',             maxMb: 100, label: 'PDF, max 100 MB' },
}

const HEADER_FORMATS = [
  { value: 'NONE', label: 'No header' },
  { value: 'TEXT', label: 'Text' },
  { value: 'IMAGE', label: 'Image' },
  { value: 'VIDEO', label: 'Video' },
  { value: 'DOCUMENT', label: 'Document' },
]

export default function HeaderFields({ format, setFormat, text, setText, vars, samples, setSamples, media, inputRef, locked }) {
  return (
    <FormSection title="Header (optional)">
      <select value={format} onChange={e => setFormat(e.target.value)} disabled={locked} aria-label="Header type" className={`${INPUT} max-md:w-full`}>
        {HEADER_FORMATS.map(h => (
          <option key={h.value} value={h.value}>{h.label}</option>
        ))}
      </select>

      {format === 'TEXT' && (
        <input
          type="text"
          value={text}
          onChange={e => setText(e.target.value)}
          aria-label="Header text"
          placeholder="Header text (max 60 chars)"
          maxLength={60}
          disabled={locked}
          className={`${INPUT} w-full`}
        />
      )}

      <SampleValues hint="Header sample value, shown to Meta for review." vars={vars} samples={samples} setSamples={setSamples} locked={locked} />

      {['IMAGE', 'VIDEO', 'DOCUMENT'].includes(format) && (
        <div className="space-y-3">
          <p className="text-sm text-un1t-subtle">
            Meta requires a real example asset for {format.toLowerCase()} headers. A placeholder URL gets the template rejected.
            The file you upload here is both submitted for approval and used at send time as the default media.
          </p>

          {!media.url ? (
            <>
              <input
                ref={inputRef}
                type="file"
                accept={MEDIA_LIMITS[format].accept}
                onChange={media.onUpload}
                disabled={locked || media.uploading}
                aria-label={`Upload ${format.toLowerCase()}`}
                className="hidden"
              />
              <Button variant="secondary" icon={Upload} loading={media.uploading} disabled={locked || media.uploading} onClick={() => inputRef.current?.click()} className="max-md:min-h-[44px]">
                {media.uploading ? 'Uploading…' : `Upload ${format.toLowerCase()}`}
              </Button>
              <p className="text-sm text-un1t-subtle">
                Requirement: {MEDIA_LIMITS[format].label}.
                Same caps for every template category: Meta limits per file type, not per category.
              </p>
            </>
          ) : (
            <div className="flex items-center gap-3 border-y border-un1t-border py-2">
              {format === 'IMAGE' && (
                <img src={media.url} alt="" className="h-11 w-11 rounded object-cover" />
              )}
              {format === 'VIDEO' && <Video size={20} className="text-un1t-subtle" aria-hidden="true" />}
              {format === 'DOCUMENT' && <FileText size={20} className="text-un1t-subtle" aria-hidden="true" />}
              <div className="min-w-0 flex-1 text-sm">
                <div className="truncate font-medium text-un1t-text">
                  {media.name || media.path?.split('/').pop() || 'Uploaded'}
                </div>
                <div className={media.handle ? 'text-un1t-subtle' : 'text-tone-apricot-ink'}>
                  {media.handle ? 'Ready for Meta approval' : 'Uploaded, but Meta has not accepted it yet. Remove it and upload it again.'}
                </div>
              </div>
              {!locked && (
                <Button variant="ghost" size="icon" icon={X} onClick={media.onClear} title="Remove and re-upload" aria-label="Remove and re-upload" className="max-md:h-11 max-md:w-11" />
              )}
            </div>
          )}

          {media.error && <NoteStrip>{media.error}</NoteStrip>}
        </div>
      )}
    </FormSection>
  )
}
