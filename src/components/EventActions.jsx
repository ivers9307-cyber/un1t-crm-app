'use client'

import { useState } from 'react'
import { ExternalLink, Copy, Check, Trash2 } from 'lucide-react'
import { Button, ConfirmDialog } from '@/components/ui'
import { useRouter } from 'next/navigation'

// ROLEUI.1 — canDelete is the page's decision (canManageEventType in
// src/lib/event-type-gates.js: the route's own rule, at the booking type's
// location). Default false: a page that does not decide shows no Delete.
export default function EventActions({ slug, eventId, eventName, canDelete = false }) {
  const router = useRouter()
  const [copied, setCopied] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [error, setError] = useState(null)

  function copyEmbed() {
    const bookingUrl = `${window?.location?.origin || ''}/book/${slug}`
    const embedCode = `<iframe src="${bookingUrl}" style="width:100%;min-height:700px;border:none;" title="Book Now"></iframe>`
    navigator.clipboard.writeText(embedCode)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  // The DELETE API for booking types is a SOFT delete (sets
  // active=false). That preserves historical bookings linking back
  // to a meaningful name in reporting / contact timelines, while
  // hiding the type from the public booking page (`active=true`
  // filter on /api/public/bookings/[slug]). Operator can re-enable
  // by editing and toggling active back on.
  async function handleDelete() {
    if (!eventId) return
    setError(null)
    setDeleting(true)
    try {
      const r = await fetch(`/api/bookings/event-types/${eventId}`, { method: 'DELETE' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j.success === false) {
        throw new Error(j.error || `Delete failed (${r.status})`)
      }
      setConfirmOpen(false)
      router.refresh()
    } catch (e) {
      setError(e.message || 'Delete failed')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button as="a" variant="secondary" size="sm" icon={ExternalLink} href={`/book/${slug}`} target="_blank" rel="noopener noreferrer">
          Preview
        </Button>
        <Button variant="secondary" size="sm" icon={copied ? Check : Copy} onClick={copyEmbed} title="Copy the code that puts this booking page on a website">
          {copied ? 'Copied!' : 'Embed'}
        </Button>
        {eventId && canDelete && (
          <Button
            variant="ghost"
            size="sm"
            icon={Trash2}
            className="!text-un1t-danger"
            onClick={() => setConfirmOpen(true)}
            title="Hide this booking type from the public page (preserves history)"
          >
            Delete
          </Button>
        )}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        danger
        title={`Delete “${eventName || 'this booking type'}”?`}
        confirmLabel="Delete booking type"
        busy={deleting}
        error={error}
        onConfirm={handleDelete}
        onClose={() => setConfirmOpen(false)}
      >
        The booking type will be hidden from the public page so no new bookings can be made.
        Existing booking history is preserved. You can re-enable it later by editing the type
        and toggling Active back on.
      </ConfirmDialog>
    </>
  )
}
