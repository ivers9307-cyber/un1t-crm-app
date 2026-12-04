'use client'

// MCPWRITES.2 — the drop zone on /communications/email-images/upload. Each
// file goes up through uploadLandingMedia, the page editor's own uploader, to
// the studio's library folder: that route applies the CRM's permission, type
// and size checks, and this component only refuses early what it would refuse
// anyway, with plainer words.

import { useRef, useState } from 'react'
import { uploadLandingMedia } from '@/lib/landing-media-upload'
import { EMAIL_IMAGE_TYPES } from '@/lib/email-image-upload'
import { Button } from '@/components/ui'

const TYPE_ERROR = 'Use a PNG, JPEG or WebP picture.'

export default function EmailImageUploader({ locationId }) {
  const inputRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState([])

  async function addFiles(fileList) {
    const files = Array.from(fileList || [])
    if (!files.length || busy) return
    setBusy(true)
    for (const file of files) {
      let outcome
      if (!EMAIL_IMAGE_TYPES.includes(file.type)) {
        outcome = { name: file.name, ok: false, error: TYPE_ERROR }
      } else {
        const res = await uploadLandingMedia({ file, locationId, kind: 'image' })
        outcome = res.success
          ? { name: file.name, ok: true, url: res.url }
          : { name: file.name, ok: false, error: res.error || 'The upload failed. Try again.' }
      }
      setResults((prev) => [outcome, ...prev])
    }
    setBusy(false)
    if (inputRef.current) inputRef.current.value = ''
  }

  return (
    <div className="space-y-4">
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer?.files) }}
        className="border-2 border-dashed border-un1t-border rounded-lg p-8 text-center"
      >
        <p className="text-un1t-text mb-3">Drop pictures here, or choose them.</p>
        <input
          ref={inputRef}
          type="file"
          accept={EMAIL_IMAGE_TYPES.join(',')}
          multiple
          className="hidden"
          data-testid="email-image-input"
          onChange={(e) => addFiles(e.target.files)}
        />
        <Button type="button" disabled={busy} onClick={() => inputRef.current?.click()}>
          {busy ? 'Uploading…' : 'Choose pictures'}
        </Button>
        <p className="text-sm text-un1t-subtle mt-3">PNG, JPEG or WebP. Large photos are made smaller before they upload.</p>
      </div>

      {results.length > 0 && (
        <ul className="space-y-2" aria-live="polite">
          {results.map((r, i) => (
            <li key={`${r.name}-${i}`} className="flex items-center gap-3">
              {r.ok && (
                <img src={r.url} alt="" className="w-12 h-12 object-cover rounded" />
              )}
              <span className={r.ok ? 'text-un1t-text' : 'text-red-700'}>
                {r.ok ? `${r.name}: added to the library.` : `${r.name}: ${r.error}`}
              </span>
            </li>
          ))}
        </ul>
      )}
      {results.some((r) => r.ok) && (
        <p className="text-sm text-un1t-subtle">You can go back to Claude now. The new pictures are ready to use.</p>
      )}
    </div>
  )
}
