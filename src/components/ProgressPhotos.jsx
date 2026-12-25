'use client'
// ProgressPhotos.jsx — CONSULTATIONS SP1
//
// Chronological (newest-first) thumbnail gallery of a contact's progress
// photos, plus an upload control. Photos live in the private
// 'consultation-photos' Supabase Storage bucket; the page generates a
// short-lived signed `url` per photo before passing them in.
//
// Props:
//   contactId — string UUID of the contact
//   photos    — Array<{ id, url (pre-signed), taken_at, label, caption }>
//
// Upload POSTs multipart (field `file` + optional label/caption) to the
// photos API; delete hits the per-photo route. router.refresh() after
// either. Every non-submit button is type="button".

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ImagePlus, Trash2 } from 'lucide-react'
import { Card, Button, ConfirmDialog, Field } from '@/components/ui'
import { FIELD, Notice, PANEL, TOUCH } from '@/components/contact/profile-ui'
import { formatRecordDay, zoneForStudio } from '@/lib/record-time'

// CONTACTDATES.1 — the day on the clock of the studio the photo was taken at.
function formatPhotoDate(iso, zone) {
  return formatRecordDay(iso, zone) ?? ''
}

// `zones` is location id → zone; `timezone` the contact's home studio zone.
export default function ProgressPhotos({ contactId, photos = [], zones = null, timezone = null }) {
  const router = useRouter()
  const fileInputRef = useRef(null)

  const [file, setFile] = useState(null)
  const [label, setLabel] = useState('')
  const [caption, setCaption] = useState('')
  const [uploading, setUploading] = useState(false)
  const [busyId, setBusyId] = useState(null)
  const [error, setError] = useState(null)
  const [deletingId, setDeletingId] = useState(null) // the photo the delete question is about

  // Newest-first (defensive — the page already orders by taken_at desc).
  const ordered = [...photos].sort((a, b) => String(b.taken_at || '').localeCompare(String(a.taken_at || '')))

  function resetForm() {
    setFile(null); setLabel(''); setCaption('')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  async function upload(e) {
    e.preventDefault()
    if (!file) return
    setUploading(true)
    setError(null)
    try {
      const fd = new FormData()
      fd.append('file', file)
      if (label.trim()) fd.append('label', label.trim())
      if (caption.trim()) fd.append('caption', caption.trim())
      // NOTE: no JSON Content-Type — let the browser set the multipart
      // boundary itself.
      const r = await fetch(`/api/contacts/${contactId}/consultation-photos`, {
        method: 'POST',
        body: fd,
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j.success === false) {
        setError(j.error || `Upload failed (${r.status})`)
        return
      }
      resetForm()
      router.refresh()
    } catch (e) {
      setError(e?.message || 'Network error')
    } finally {
      setUploading(false)
    }
  }

  async function deletePhoto(pid) {
    setBusyId(pid)
    setError(null)
    try {
      const r = await fetch(`/api/contacts/${contactId}/consultation-photos/${pid}`, { method: 'DELETE' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j.success === false) {
        setError(j.error || `Failed (${r.status})`)
        return
      }
      router.refresh()
    } catch (e) {
      setError(e?.message || 'Network error')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Card title="Progress photos">
      {error && (
        <Notice className="mb-3">{error}</Notice>
      )}

      {/* Upload control */}
      <form onSubmit={upload} className={`mb-4 space-y-3 ${PANEL}`}>
        <Field id="photo-file" label="Photo">
          {(p) => (
            <input
              {...p}
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
              className="block w-full text-sm text-un1t-subtle file:mr-3 file:rounded-lg file:border-0 file:bg-un1t-bg file:px-3 file:py-2 max-md:file:min-h-[44px] file:text-sm file:font-medium file:text-un1t-text"
            />
          )}
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field id="photo-label" label="Label">
            {(p) => (
              <input
                {...p}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. Front"
                className={FIELD}
              />
            )}
          </Field>
          <Field id="photo-caption" label="Caption">
            {(p) => (
              <input
                {...p}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="Optional note"
                className={FIELD}
              />
            )}
          </Field>
        </div>
        <Button type="submit" size="sm" className={TOUCH} icon={ImagePlus} loading={uploading} disabled={!file}>Upload photo</Button>
      </form>

      {/* Gallery */}
      {ordered.length === 0 ? (
        <p className="text-sm text-un1t-subtle">No progress photos yet.</p>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {ordered.map((photo) => (
            <figure key={photo.id} className="group relative overflow-hidden rounded-lg bg-un1t-surface green:rounded-[12px]">
              {/* Plain <img>: the src is a short-lived signed Storage URL,
                  not a next/image-whitelisted host. */}
              <img
                src={photo.url}
                alt={photo.label || photo.caption || 'Progress photo'}
                className="w-full h-40 object-cover"
              />
              <button
                type="button"
                aria-label="Delete photo"
                disabled={busyId === photo.id}
                onClick={() => setDeletingId(photo.id)}
                className="absolute right-1.5 top-1.5 inline-flex h-11 w-11 items-center justify-center rounded-lg bg-black/60 text-white transition-opacity focus-visible:opacity-100 disabled:opacity-50 md:h-8 md:w-8 md:opacity-0 md:group-hover:opacity-100"
              >
                <Trash2 size={16} aria-hidden="true" />
              </button>
              <figcaption className="px-2 py-1.5">
                <p className="text-xs text-un1t-subtle">{formatPhotoDate(photo.taken_at, zoneForStudio(zones, photo.location_id, timezone))}</p>
                {photo.label && <p className="truncate text-sm font-medium text-un1t-text">{photo.label}</p>}
                {photo.caption && <p className="truncate text-xs text-un1t-subtle">{photo.caption}</p>}
              </figcaption>
            </figure>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deletingId)}
        title="Delete this photo?"
        confirmLabel="Delete photo"
        danger
        onClose={() => setDeletingId(null)}
        onConfirm={() => { const pid = deletingId; setDeletingId(null); deletePhoto(pid) }}
      />
    </Card>
  )
}
