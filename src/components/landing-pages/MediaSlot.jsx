'use client'

import { useState } from 'react'
import { Loader2, ImagePlus, X as XIcon, Video } from 'lucide-react'
import { Button } from '@/components/ui'
import { TOUCH } from '@/components/landing-pages/fields'
import MediaPicker from '@/components/landing-page/MediaPicker'

// MEDIALIB.1 — `onPickExisting(item)` adds a "Choose existing" action under the
// slot: the picker's item ({ url, poster_url, … }) goes through the caller's
// own setter, the same one its upload path ends in.
export default function MediaSlot({ url, onClear, onUpload, onPickExisting, uploading, error, accept, label, kind, progress }) {
  const [picking, setPicking] = useState(false)
  return (
    <div className="flex flex-col items-start gap-2">
      {url ? (
        <div className="relative inline-block">
          {kind === 'video' ? (
            <video src={url} className="h-24 w-40 rounded-lg border border-un1t-border bg-black object-cover" muted playsInline autoPlay loop />
          ) : (
             
            <img src={url} alt="Preview" className="h-24 w-40 rounded-lg border border-un1t-border object-cover" />
          )}
          <button
            type="button"
            onClick={onClear}
            className="absolute -right-5 -top-5 grid h-11 w-11 place-items-center text-un1t-text"
            title="Clear"
            aria-label="Clear"
          >
            <span className="grid h-7 w-7 place-items-center rounded-full border border-un1t-border bg-un1t-bg shadow-sm hover:bg-un1t-control"><XIcon size={15} aria-hidden="true" /></span>
          </button>
        </div>
      ) : (
        <label className={`flex h-24 w-40 cursor-pointer flex-col items-center justify-center gap-1 px-2 focus-within:ring-2 focus-within:ring-un1t-accent rounded-lg border border-dashed border-un1t-muted bg-un1t-bg text-center text-sm text-un1t-subtle hover:border-un1t-accent hover:text-un1t-text ${uploading ? 'pointer-events-none opacity-50' : ''}`}>
          {uploading
            ? <Loader2 size={18} className="animate-spin" />
            : (kind === 'video' ? <Video size={18} /> : <ImagePlus size={18} />)}
          <span>
            {progress?.phase === 'compress'
              ? `Compressing… ${Math.round(progress.percent || 0)}%`
              : progress?.phase === 'upload'
                ? 'Uploading…'
                : uploading ? 'Uploading…' : label}
          </span>
          <input
            type="file"
            accept={accept}
            className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) onUpload(f); e.target.value = '' }}
          />
        </label>
      )}
      {onPickExisting && (
        <>
          <Button size="sm" variant="secondary" className={TOUCH} onClick={() => setPicking(true)} disabled={uploading}>
            {url ? `Choose a different ${kind === 'video' ? 'video' : 'image'}` : 'Choose existing'}
          </Button>
          <MediaPicker
            open={picking}
            kind={kind === 'video' ? 'video' : 'image'}
            onClose={() => setPicking(false)}
            onPick={onPickExisting}
          />
        </>
      )}
      {error && <p role="alert" className="text-sm text-tone-rose-ink">{error}</p>}
    </div>
  )
}
